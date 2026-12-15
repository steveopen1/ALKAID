package server

import (
	"context"
	"log"
	"sync"
)

// taskWorkerPool owns the desired slot plan and every live worker loop for one
// task, including loops that were told to retire. A retired slot keeps its work
// until its current intent finishes; its name is only reused for a new loop once
// the old loop has fully exited.
type taskWorkerPool struct {
	mu      sync.Mutex
	runtime *taskRuntime
	task    *Task
	loops   map[string]*workerSlotRuntime
	desired map[string]WorkerSlot
}

type workerSlotRuntime struct {
	pool    *taskWorkerPool
	slot    WorkerSlot
	idleCtx context.Context
	retire  context.CancelFunc
}

// desiredWorkerSlots expands the task's current worker settings into slots.
// Per-task worker_count overrides the global default; otherwise the global
// pool layout (or legacy count) is used.
func (e *Engine) desiredWorkerSlots(t *Task) []WorkerSlot {
	slots, err := workerSlotsForTask(t, e.m.WorkerPools(), e.m.Workers())
	if err != nil {
		log.Printf("[engine] task %s worker pool invalid, using legacy workers: %v", t.ID, err)
		slots, _ = ExpandWorkerSlots(nil, workerCountForTask(t, e.m.Workers()))
	}
	return slots
}

// ReconcileWorkers applies the latest persisted worker settings to a running
// task without interrupting it: removed slots are asked to retire after their
// current claim (the executor itself is not cancelled), added slots start right
// away. Claim and retirement share pool.mu so a retired loop can never claim a
// new intent after this returns.
func (e *Engine) ReconcileWorkers(t *Task) {
	if t == nil {
		return
	}
	e.deleteMu.RLock()
	defer e.deleteMu.RUnlock()
	if e.IsDeleting(t.ID) {
		return
	}
	value, ok := e.workerPools.Load(t.ID)
	if !ok {
		return
	}
	pool := value.(*taskWorkerPool)
	pool.mu.Lock()
	defer pool.mu.Unlock()
	if pool.runtime.ctx.Err() != nil {
		return
	}
	slots := e.desiredWorkerSlots(t)
	pool.desired = make(map[string]WorkerSlot, len(slots))
	for _, slot := range slots {
		pool.desired[slot.Name] = slot
	}
	for name, loop := range pool.loops {
		if slot, keep := pool.desired[name]; !keep || slot != loop.slot {
			loop.retire()
		}
	}
	for _, slot := range slots {
		if pool.loops[slot.Name] == nil {
			e.startWorkerSlotLocked(pool, slot)
		}
	}
}

// ReconcileDefaultWorkers is called after a global workers/pool save. Tasks with
// an explicit per-task override keep their count; only tasks following the
// global default are resized.
func (e *Engine) ReconcileDefaultWorkers() {
	if e == nil {
		return
	}
	var tasks []*Task
	e.workerPools.Range(func(_, value any) bool {
		if pool, ok := value.(*taskWorkerPool); ok && pool != nil && pool.task != nil {
			tasks = append(tasks, pool.task)
		}
		return true
	})
	for _, t := range tasks {
		if t.lifecycleSnapshot().WorkerCount == 0 {
			e.ReconcileWorkers(t)
		}
	}
}

// WorkerCounts returns the number of live worker loops (including draining
// loops waiting for their current intent) and the desired slot count.
func (e *Engine) WorkerCounts(t *Task) (actual, target int) {
	if t == nil {
		return 0, 0
	}
	if value, ok := e.workerPools.Load(t.ID); ok {
		pool := value.(*taskWorkerPool)
		pool.mu.Lock()
		defer pool.mu.Unlock()
		return len(pool.loops), len(pool.desired)
	}
	return 0, len(e.desiredWorkerSlots(t))
}

// startWorkerSlotLocked registers and launches one worker loop. Caller holds
// deleteMu.RLock and pool.mu, so StopTask cannot race WaitGroup.Add.
func (e *Engine) startWorkerSlotLocked(pool *taskWorkerPool, slot WorkerSlot) {
	idleCtx, retire := context.WithCancel(pool.runtime.ctx)
	loop := &workerSlotRuntime{pool: pool, slot: slot, idleCtx: idleCtx, retire: retire}
	pool.loops[slot.Name] = loop
	plan := make(map[string]int64)
	if old, ok := e.slotPlans.Load(pool.task.ID); ok {
		for name, profile := range old.(map[string]int64) {
			plan[name] = profile
		}
	}
	plan[slot.Name] = slot.ProfileID
	e.slotPlans.Store(pool.task.ID, plan)
	pool.runtime.wg.Add(1)
	runTaskRoutine(pool.runtime, "worker "+slot.Name+" task="+pool.task.ID, func(ctx context.Context) {
		defer e.finishWorkerSlot(loop)
		e.workerLoop(ctx, pool.task, slot, loop)
	})
}

// finishWorkerSlot drops the loop registration and re-launches the slot when
// the desired plan still asks for it (a retired shell replaced by a resize).
func (e *Engine) finishWorkerSlot(loop *workerSlotRuntime) {
	loop.retire()
	e.deleteMu.RLock()
	defer e.deleteMu.RUnlock()
	pool := loop.pool
	pool.mu.Lock()
	defer pool.mu.Unlock()
	if pool.loops[loop.slot.Name] == loop {
		delete(pool.loops, loop.slot.Name)
	}
	e.slotState.Delete(pool.task.ID + "/" + loop.slot.Name)
	if !e.IsDeleting(pool.task.ID) && pool.runtime.ctx.Err() == nil {
		if slot, needed := pool.desired[loop.slot.Name]; needed && pool.loops[loop.slot.Name] == nil {
			e.startWorkerSlotLocked(pool, slot)
		}
	}
}
