package agent

import (
	"encoding/json"
	"testing"

	"artex/db"
)

// 意图级 complexity 只认 simple/deep；其余（含拼错、大小写混写、空）一律当未声明，
// 由按角色的默认兜住。意图级调参错了会直接降低执行质量，宁可不覆盖。
func TestIntentComplexity(t *testing.T) {
	cases := []struct {
		payload string
		want    string
	}{
		{`{"summary":"x","complexity":"simple"}`, "simple"},
		{`{"summary":"x","complexity":"DEEP"}`, "deep"},
		{`{"summary":"x","complexity":" deep "}`, "deep"},
		{`{"summary":"x","complexity":"medium"}`, ""},   // 不认识 → 不覆盖
		{`{"summary":"x","complexity":""}`, ""},         // 空 → 不覆盖
		{`{"summary":"x"}`, ""},                         // 缺字段 → 不覆盖
		{`{}`, ""},                                      // 空 payload 内容
		{`not-json`, ""},                                // 坏 JSON → 不覆盖
	}
	for _, c := range cases {
		n := &db.Node{Payload: json.RawMessage(c.payload)}
		if got := intentComplexity(n); got != c.want {
			t.Errorf("intentComplexity(%s)=%q want %q", c.payload, got, c.want)
		}
	}
	if got := intentComplexity(nil); got != "" {
		t.Errorf("nil intent should yield empty, got %q", got)
	}
}

// normalizeComplexity 是 add_intent 侧的同一白名单，两边必须一致。
func TestNormalizeComplexity(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{"simple", "simple"}, {"Simple", "simple"}, {"deep", "deep"},
		{"medium", ""}, {"", ""}, {"  ", ""}, {"DEEP ", "deep"},
	} {
		if got := normalizeComplexity(c.in); got != c.want {
			t.Errorf("normalizeComplexity(%q)=%q want %q", c.in, got, c.want)
		}
	}
}
