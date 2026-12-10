package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"sync"
	"time"

	"artex/db"
)

// 效率看板的实时推送。
//
// 设计取舍：完整聚合（24h activity 的窗口函数）实测约 0.9s，不能 3 秒一次；
// 所以拆两层——
//   - 重层（慢意图/工具耗时/上下文趋势）：每 20 秒重算一次，多客户端共享；
//   - 轻层（分角色延迟/吞吐/运行跨度/在跑意图）：每帧都查，代价几毫秒；
// 每帧把两层合并后推给前端。前端据此拿到「在跑意图在长、工具调用数在涨」的实时感，
// 而重表不会每 3 秒抖一次。

const (
	effStreamInterval = 3 * time.Second
	effHeavyTTL       = 20 * time.Second
)

type effHeavy struct {
	at   time.Time
	data *db.TaskEfficiency
}

var effHeavyCache = struct {
	sync.Mutex
	m map[string]effHeavy
}{m: map[string]effHeavy{}}

// TaskEfficiencySnapshot 组装一帧：轻层实时 + 重层缓存，再补算时间去向与诊断。
func (s *Server) TaskEfficiencySnapshot(taskID string, t *Task, hours int) (map[string]any, error) {
	workers := s.m.Workers()
	if workers <= 0 {
		workers = 1
	}
	key := fmt.Sprintf("%s/%d", taskID, hours)

	effHeavyCache.Lock()
	h, ok := effHeavyCache.m[key]
	effHeavyCache.Unlock()

	var heavy *db.TaskEfficiency
	if ok && time.Since(h.at) < effHeavyTTL {
		heavy = h.data
	} else {
		full, err := s.m.pg.TaskEfficiency(t.ExpID, hours)
		if err != nil {
			return nil, err
		}
		heavy = full
		effHeavyCache.Lock()
		effHeavyCache.m[key] = effHeavy{at: time.Now(), data: full}
		effHeavyCache.Unlock()
	}

	fast, err := s.m.pg.TaskEfficiencyFast(t.ExpID, hours)
	if err != nil {
		return nil, err
	}
	merged := *heavy
	merged.ByRole = fast.ByRole
	merged.Throughput = fast.Throughput
	merged.ActiveSpanSec = fast.ActiveSpanSec
	merged.Live = fast.Live
	merged.TimeSplit.LLMSec = fast.TimeSplit.LLMSec

	span := merged.ActiveSpanSec
	if span <= 0 {
		span = int64(hours) * 3600
	}
	merged.TimeSplit.TotalSec = span * int64(workers)
	merged.TimeSplit.IdleSec = merged.TimeSplit.TotalSec - merged.TimeSplit.LLMSec - merged.TimeSplit.ToolSec
	if merged.TimeSplit.IdleSec < 0 {
		merged.TimeSplit.IdleSec = 0
	}
	if w := findByRole(merged.ByRole, "worker"); w != nil && w.AvgMS > 0 {
		for i := range merged.SlowIntents {
			est := int64(float64(merged.SlowIntents[i].ToolCalls) * float64(w.AvgMS) / 1000)
			if est > merged.SlowIntents[i].Sec {
				est = merged.SlowIntents[i].Sec
			}
			merged.SlowIntents[i].LLMSec = est
			merged.SlowIntents[i].ToolSec = merged.SlowIntents[i].Sec - est
			if merged.SlowIntents[i].ToolSec < 0 {
				merged.SlowIntents[i].ToolSec = 0
			}
		}
	}

	return map[string]any{
		"efficiency":  merged,
		"workers":     workers,
		"diagnosis":   efficiencyDiagnosis(&merged, workers),
		"server_time": time.Now().Format(time.RFC3339),
	}, nil
}

// efficiencyStream 是效率看板的 SSE：连上先推一帧，之后每 3 秒一帧，客户端断开即退。
func (s *Server) efficiencyStream(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeErr(w, 500, "服务端不支持流式输出")
		return
	}
	hours := 24
	if v := r.URL.Query().Get("hours"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 168 {
			hours = n
		}
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	send := func() bool {
		snap, err := s.TaskEfficiencySnapshot(t.ID, t, hours)
		if err != nil {
			b, _ := json.Marshal(map[string]string{"error": err.Error()})
			fmt.Fprintf(w, "event: error\ndata: %s\n\n", b)
			flusher.Flush()
			return true
		}
		b, _ := json.Marshal(snap)
		fmt.Fprintf(w, "data: %s\n\n", b)
		flusher.Flush()
		return true
	}

	send()
	tick := time.NewTicker(effStreamInterval)
	defer tick.Stop()
	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			send()
		}
	}
}
