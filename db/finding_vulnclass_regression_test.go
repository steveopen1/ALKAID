package db

import (
	"strings"
	"testing"
	"time"
)

// 回归：标题清洗绝不能挂住。旧实现在「第一个括号无内部标记 + 后面还有括号」
// 时原地死循环，而这条路径在 report_finding 的事务里（会挂住 PG 事务）。
// 下面 4 条取自生产库真实标题。
func TestNormalizeFindingTitleNeverHangs(t *testing.T) {
	titles := []string{
		`58.215.229.154:38088 nginx 默认页被植入"venus"黑帽SEO/挂马脚本(brmidyrvj.php C2)，按 Host 差异投毒(cloaking)`,
		`/patient/v1/evaluation/getEvaluation 水平越权(BOLA)：任意患者 token 按可枚举 evaluationId 读取全量评价(PH)`,
		`112.25.69.225:1090 供应商门户未授权导出完整采购品类树（252 节点）与全量系统数据字典（1229 条/318 类型）`,
		`跨应用会话复用：门户(ey-portal)签发的 EJ-TOKEN 被 PMS(erjia) 应用后端复用`,
		`（甲）测试（乙）`,
		`A（x）（y）（z）（w）`,
	}
	for _, in := range titles {
		done := make(chan string, 1)
		go func(s string) { done <- NormalizeFindingTitle(s) }(in)
		select {
		case out := <-done:
			t.Logf("ok %q -> %q", truncRunes(in, 40), truncRunes(out, 60))
		case <-time.After(3 * time.Second):
			t.Fatalf("NormalizeFindingTitle 卡死：%q", in)
		}
	}
}

// 回归：剥内部标记 + 截断。
func TestNormalizeFindingTitleStripsMarkers(t *testing.T) {
	cases := map[string]string{
		`某系统未授权导出数据（来源链完整版，取代 finding #224）`: `某系统未授权导出数据`,
		`某系统 SQL 注入 / 取代 #123`:               `某系统 SQL 注入`,
		`某平台(8443) 未授权访问（确认 admin 存在）`:       `某平台(8443) 未授权访问（确认 admin 存在）`,
	}
	for in, want := range cases {
		if got := NormalizeFindingTitle(in); got != want {
			t.Errorf("NormalizeFindingTitle(%q) = %q, want %q", in, got, want)
		}
	}
}

// 回归：包含匹配必须按词边界，别把 forced/source/resource 判成 rce。
func TestNormalizeVulnClassWordBoundary(t *testing.T) {
	cases := map[string]string{
		"forced_browsing":        "other",
		"source_code_disclosure": "other",
		"resource_exhaustion":    "other",
		"rce_via_upload":         "rce",
		"blind_sqli":             "sqli",
		"stored_xss":             "xss",
		"information_disclosure": "info_leak",
		"获取目标权限":                 "privesc",
		"SQL注入":                  "sqli",
	}
	for in, want := range cases {
		if got := NormalizeVulnClass(in); got != want {
			t.Errorf("NormalizeVulnClass(%q) = %q, want %q", in, got, want)
		}
	}
}

// 回归：兜底类别 other 不参与去重键，否则两条不同的漏洞会被并成一条。
func TestFindingDedupKeySkipsOther(t *testing.T) {
	ev := "POST /api/order HTTP/1.1\nHost: pms.example.com\n\n{}"
	if key := findingDedupKey("other", []int64{7}, ev); key != "" {
		t.Fatalf("other 类别应跳过去重，实际 key=%q", key)
	}
	if key := findingDedupKey("sqli", []int64{7}, ev); key == "" {
		t.Fatal("正常类别必须能算出 key")
	}
}

func truncRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

// 原始报文与干净 URL 应生成同一个去重键（Host 头提取的回归）。
func TestDedupRawMessageMatchesCleanURL(t *testing.T) {
	raw := "POST /api/orders?id=1 HTTP/1.1\nHost: a.com\nContent-Type: application/json\n\n{}"
	clean := "curl -s https://a.com/api/orders?user_id=1"
	k1 := findingDedupKey("sqli", []int64{1}, raw)
	k2 := findingDedupKey("sqli", []int64{1}, clean)
	if k1 == "" || k2 == "" {
		t.Fatalf("去重键为空：raw=%q clean=%q", k1, k2)
	}
	if k1 != k2 {
		t.Fatalf("原始报文与干净 URL 未归一到同一键：%s vs %s（%s）", k1, k2, DedupDiagnostics("sqli", []int64{1}, raw))
	}
	if !strings.Contains(DedupDiagnostics("sqli", []int64{1}, raw), "a.com/api/orders") {
		t.Logf("诊断串=%s", DedupDiagnostics("sqli", []int64{1}, raw))
	}
}
