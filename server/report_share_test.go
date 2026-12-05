package server

// 交付链接令牌：签名、篡改、过期、畸形输入。链接一旦泄漏就是报告泄漏，
// 校验逻辑必须钉死。

import (
	"strings"
	"testing"
	"time"
)

func TestShareTokenRoundTrip(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	exp := time.Now().Add(time.Hour).Unix()
	tok := makeShareToken(key, 42, exp)
	id, gotExp, err := parseShareToken(key, tok)
	if err != nil {
		t.Fatalf("有效令牌应通过，实际 %v", err)
	}
	if id != 42 {
		t.Fatalf("report id 应为 42，实际 %d", id)
	}
	if gotExp.Unix() != exp {
		t.Fatalf("过期时间不一致：%d != %d", gotExp.Unix(), exp)
	}
}

func TestShareTokenRejectsTamperedID(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	exp := time.Now().Add(time.Hour).Unix()
	tok := makeShareToken(key, 42, exp)
	parts := strings.SplitN(tok, ".", 2)
	// 换一个 payload（不同 report id），签名必须对不上。
	forged := makeShareToken(key, 43, exp)
	forgedPayload := strings.SplitN(forged, ".", 2)[0]
	if _, _, err := parseShareToken(key, forgedPayload+"."+parts[1]); err == nil {
		t.Fatal("篡改 payload 后必须拒绝")
	}
}

func TestShareTokenRejectsWrongKey(t *testing.T) {
	exp := time.Now().Add(time.Hour).Unix()
	tok := makeShareToken([]byte("key-A-0123456789abcdef0123456789"), 7, exp)
	if _, _, err := parseShareToken([]byte("key-B-0123456789abcdef0123456789"), tok); err == nil {
		t.Fatal("换签名密钥后必须拒绝")
	}
}

func TestShareTokenRejectsExpired(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	tok := makeShareToken(key, 1, time.Now().Add(-time.Minute).Unix())
	if _, _, err := parseShareToken(key, tok); err == nil || !strings.Contains(err.Error(), "过期") {
		t.Fatalf("过期令牌应报过期，实际 %v", err)
	}
}

func TestShareTokenRejectsGarbage(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	for _, tok := range []string{"", "abc", "a.b", "....", "%%%.%%%"} {
		if _, _, err := parseShareToken(key, tok); err == nil {
			t.Fatalf("畸形令牌 %q 必须拒绝", tok)
		}
	}
}

// ── 章节解析 ──

func TestParseReportSections(t *testing.T) {
	if got := parseReportSections(""); got != nil {
		t.Fatalf("空值应表示全选(nil)，实际 %v", got)
	}
	got := parseReportSections("1,4")
	if got["ch1"] != true || got["ch4"] != true || got["ch2"] || got["ch3"] || got["ch5"] {
		t.Fatalf("chapters=1,4 解析错误：%v", got)
	}
	// 非法值全部忽略；一个都不合法时退回全选，避免生成空报告。
	if got := parseReportSections("9,abc"); got != nil {
		t.Fatalf("全非法应退回全选(nil)，实际 %v", got)
	}
	if got := parseReportSections("1,9"); !got["ch1"] || got["ch2"] {
		t.Fatalf("混合非法值应只保留合法项：%v", got)
	}
}
