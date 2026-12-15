package server

import (
	"testing"
	"time"
)

func TestNoResultRemaining(t *testing.T) {
	for _, tc := range []struct {
		name  string
		state taskLifecycleState
		want  time.Duration
	}{
		{"running", taskLifecycleState{Status: "running", ActiveRunSeconds: 20, RunSegmentStartedAt: 100}, 10 * time.Second},
		{"paused", taskLifecycleState{Status: "running", ActiveRunSeconds: 20, RunSegmentStartedAt: 100, Paused: true}, 40 * time.Second},
		{"queued", taskLifecycleState{Status: "running", ActiveRunSeconds: 20, RunSegmentStartedAt: 100, Queued: true}, 40 * time.Second},
		{"schedule closed", taskLifecycleState{Status: "paused", ActiveRunSeconds: 20, RunSegmentStartedAt: 100, PauseReason: "paused_by_schedule"}, 40 * time.Second},
		{"revived", taskLifecycleState{Status: "running", ActiveRunSeconds: 200, NoResultBaseSeconds: 200, RunSegmentStartedAt: 100}, 30 * time.Second},
		{"due", taskLifecycleState{Status: "running", ActiveRunSeconds: 60}, 0},
		{"overdue", taskLifecycleState{Status: "running", ActiveRunSeconds: 1000}, 0},
		{"no segment", taskLifecycleState{Status: "running"}, time.Minute},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := noResultRemaining(60, tc.state, 130); got != tc.want {
				t.Fatalf("remaining=%s, want %s", got, tc.want)
			}
		})
	}
}
