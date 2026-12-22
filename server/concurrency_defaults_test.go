package server

import "testing"

// TestConcurrencyDefaultsSnapshot locks the defaults confirmed in the live
// console on 2026-12-22: four concurrent work agents, a disabled global
// running-task cap, and five as the limit shown/enforced once that cap is on.
func TestConcurrencyDefaultsSnapshot(t *testing.T) {
	if defaultWorkers != 4 {
		t.Fatalf("defaultWorkers = %d, want 4", defaultWorkers)
	}
	if defaultConcurrencyEnabled {
		t.Fatal("defaultConcurrencyEnabled = true, want false")
	}
	if defaultConcurrencyLimit != 5 {
		t.Fatalf("defaultConcurrencyLimit = %d, want 5", defaultConcurrencyLimit)
	}
}
