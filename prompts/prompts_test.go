package prompts

import (
	"os"
	"path/filepath"
	"testing"
)

var want = []string{"planner", "worker", "goals", "mainagent", "auto", "asset_mapper", "pentest", "review", "vuln_dispatcher", "reporter", "retester", "reproducer", "tool_keeper", "forensics", "trace_cleaner", "assistant", "compression_system", "stall_review", "opsec_block", "finding_title_block", "historical_finding_review", "goals_scope_tail"}

func TestEmbeddedPromptsPresent(t *testing.T) {
	for _, k := range want {
		if len(Text(k)) < 80 {
			t.Fatalf("%s 提示词缺失或过短", k)
		}
	}
}

func TestPromptDirOverride(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "worker.md"), []byte("OVERRIDE_BODY"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ARTEX_PROMPT_DIR", dir)
	Reset()
	defer Reset()
	if got := Text("worker"); got != "OVERRIDE_BODY" {
		t.Fatalf("目录覆盖未生效: %q", got)
	}
	if len(Text("planner")) < 80 {
		t.Fatal("覆盖不应影响其他键")
	}
}
