package server

import (
	"testing"

	"artex/db"
)

func TestWorkerCountsWithoutPoolUsesTargetOnly(t *testing.T) {
	m, err := NewManager(t.TempDir(), "")
	if err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	t.Cleanup(func() { m.Close() })
	e := NewEngine(m)
	actual, target := e.WorkerCounts(&Task{WorkerCount: 3})
	if actual != 0 || target != 3 {
		t.Fatalf("counts=%d/%d, want 0/3", actual, target)
	}
}

func TestWorkerCountForTaskCapsOverride(t *testing.T) {
	if got := workerCountForTask(&Task{WorkerCount: db.MaxTaskWorkerCount + 5}, 2); got != db.MaxTaskWorkerCount {
		t.Fatalf("got %d, want %d", got, db.MaxTaskWorkerCount)
	}
}

func TestReconcileWorkersNoopWithoutPool(t *testing.T) {
	e := NewEngine(&Manager{})
	e.ReconcileWorkers(&Task{ID: "1", WorkerCount: 2})
	e.ReconcileDefaultWorkers()
}
