package db

// ═══ vulnclass 受控词表：归一 ═══
//
// 归一函数是「自由文本 → 枚举」的最后一道闸门。它出错会连带影响：
// 去重键（空值直接跳过去重）、派发判断、前端分类。所以边界要钉死。

import (
	"strings"
	"testing"
)

func TestNormalizeVulnClassKeepsValidValues(t *testing.T) {
	for _, c := range VulnClasses {
		if got := NormalizeVulnClass(c); got != c {
			t.Fatalf("词表内值 %q 不该被改动，实际 %q", c, got)
		}
	}
	// 大小写与空白应被吃掉。
	if got := NormalizeVulnClass("  SQLI  "); got != "sqli" {
		t.Fatalf("大小写/空白应归一，实际 %q", got)
	}
}

func TestNormalizeVulnClassNeverReturnsEmpty(t *testing.T) {
	// 空值会让去重键失效（findingDedupKey 返回 ""），必须落 other。
	for _, in := range []string{"", "   ", "\t\n"} {
		if got := NormalizeVulnClass(in); got != "other" {
			t.Fatalf("空输入 %q 应落 other，实际 %q", in, got)
		}
	}
}

func TestNormalizeVulnClassMapsChineseDirtyValue(t *testing.T) {
	// 真实数据里出现过的脏值。
	cases := map[string]string{
		"获取目标权限": "privesc",
		"获取权限":   "privesc",
		"提权":     "privesc",
	}
	for in, want := range cases {
		if got := NormalizeVulnClass(in); got != want {
			t.Fatalf("%q 应映射到 %q，实际 %q", in, want, got)
		}
	}
}

func TestNormalizeVulnClassMapsAliases(t *testing.T) {
	cases := map[string]string{
		"sql_injection":         "sqli",
		"command_injection":     "rce",
		"idor":                  "logic_flaw",
		"broken_access_control": "logic_flaw",
		"hardcoded_secret":      "weak_credential",
		"arbitrary_file_read":   "path_traversal",
		"info_disclosure":       "info_leak",
	}
	for in, want := range cases {
		if got := NormalizeVulnClass(in); got != want {
			t.Fatalf("别名 %q 应映射到 %q，实际 %q", in, want, got)
		}
	}
}

func TestNormalizeVulnClassHandlesSuffixVariants(t *testing.T) {
	// 带后缀的写法：按包含匹配归到具体类。
	cases := map[string]string{
		"sqli_blind":     "sqli",
		"xss_stored":     "xss",
		"rce_via_upload": "rce",
		"webshell_php":   "webshell",
	}
	for in, want := range cases {
		if got := NormalizeVulnClass(in); got != want {
			t.Fatalf("%q 应按包含匹配到 %q，实际 %q", in, want, got)
		}
	}
}

func TestNormalizeVulnClassUnknownFallsToOther(t *testing.T) {
	// 完全不认识的词必须落 other，不能猜出一个相近的。
	for _, in := range []string{"weird_thing", "未知类型", "abc123"} {
		if got := NormalizeVulnClass(in); got != "other" {
			t.Fatalf("未知值 %q 应落 other，实际 %q", in, got)
		}
	}
}

func TestVulnClassSetMatchesList(t *testing.T) {
	// 词表与集合必须一致，避免有人只改一处。
	if len(VulnClassSet) != len(VulnClasses) {
		t.Fatalf("集合大小 %d 与词表长度 %d 不一致", len(VulnClassSet), len(VulnClasses))
	}
	for _, c := range VulnClasses {
		if !VulnClassSet[c] {
			t.Fatalf("词表值 %q 不在集合里", c)
		}
	}
}

// 派发逻辑依赖这几个值存在（execution_mode=foothold 档只看它们）。
// 删词条前必须先改派发逻辑，这条测试防止有人无意识删掉。
func TestVulnClassesCoverDispatchDependencies(t *testing.T) {
	for _, required := range []string{
		"getshell", "webshell", "reverse_shell",
		"rce", "file_upload", "deserialization", "privesc",
		"sqli", "ssrf", "logic_flaw", "info_leak", "unauthorized_api",
	} {
		if !VulnClassSet[required] {
			t.Fatalf("派发/execution_mode 逻辑依赖 %q，不能从词表删除", required)
		}
	}
}

// ── 标题清洗 ──

func TestNormalizeFindingTitleStripsInternalMarkers(t *testing.T) {
	cases := map[string]string{
		// 真实数据里出现过的形态
		"SQL 注入批量导出 OSS 对象键致内部账单匿名下载（finding #224 来源链完整版，取代 #224）": "SQL 注入批量导出 OSS 对象键致内部账单匿名下载",
		"私有制品库 Nexus 免鉴权暴露（来源链完整版）":                                "私有制品库 Nexus 免鉴权暴露",
		"Nacos 配置中心未授权访问 / 取代 #255":                                "Nacos 配置中心未授权访问",
	}
	for in, want := range cases {
		if got := NormalizeFindingTitle(in); got != want {
			t.Fatalf("清洗失败\n  输入: %q\n  期望: %q\n  实际: %q", in, want, got)
		}
	}
}

func TestNormalizeFindingTitleKeepsNormalParens(t *testing.T) {
	// 不含内部标记的括号要保留 —— 那通常是有效信息（如 CVE 编号、组件名）。
	in := "Apache Shiro 反序列化（CVE-2016-4437）导致远程命令执行"
	if got := NormalizeFindingTitle(in); got != in {
		t.Fatalf("正常括号不该被删，实际 %q", got)
	}
}

func TestNormalizeFindingTitleTruncatesLong(t *testing.T) {
	long := strings.Repeat("很长的漏洞描述文字", 30)
	got := NormalizeFindingTitle(long)
	if len([]rune(got)) > 121 {
		t.Fatalf("应截断到 120 字以内，实际 %d", len([]rune(got)))
	}
	if !strings.HasSuffix(got, "…") {
		t.Fatal("截断后应带省略号")
	}
}

func TestNormalizeFindingTitleCollapsesWhitespace(t *testing.T) {
	if got := NormalizeFindingTitle("  多个   空格\n和换行  "); got != "多个 空格 和换行" {
		t.Fatalf("空白应折叠，实际 %q", got)
	}
}

// ── 去重目标提取：原始 HTTP 报文 vs 干净 URL 必须同键 ──
//
// 真实场景：worker 的 evidence 常常直接贴原始请求报文（多行，含 Host 头），
// 而 scopetext.Targets 不解析 Host 头 —— 修复前这类 evidence 提取不到 target、
// 去重键为空、被直接跳过，导致重复上报漏判。

func TestDedupTargetFromRawHTTPMessage(t *testing.T) {
	raw := "POST /api/auth HTTP/1.1\nHost: pms.example.com\nContent-Type: application/json\n\n{\"user\":\"a\"}"
	clean := "https://pms.example.com/api/auth"

	gotRaw := normalizeDedupTarget(raw)
	gotClean := normalizeDedupTarget(clean)
	if gotRaw == "" {
		t.Fatal("原始 HTTP 报文应能提取出 target")
	}
	if gotRaw != gotClean {
		t.Fatalf("两种证据形态应归一成同一 target\n  报文: %q\n  URL : %q", gotRaw, gotClean)
	}
	// 键也必须相同 —— 这是去重真正比较的东西。
	if k1, k2 := findingDedupKey("sqli", nil, raw), findingDedupKey("sqli", nil, clean); k1 != k2 {
		t.Fatalf("去重键应相同\n  报文: %q\n  URL : %q", k1, k2)
	}
}

func TestDedupTargetIgnoresQueryString(t *testing.T) {
	// 同一端点的不同参数应视为同一目标（越权/注入本来就是"同端点不同参数"）。
	a := "GET /api/orders?user_id=1 HTTP/1.1\nHost: a.example.com"
	b := "GET /api/orders?user_id=999 HTTP/1.1\nHost: a.example.com"
	if normalizeDedupTarget(a) != normalizeDedupTarget(b) {
		t.Fatal("query 不同应归一成同一目标")
	}
}

func TestDedupTargetNeedsBothRequestLineAndHost(t *testing.T) {
	// 只有请求行没有 Host：不能猜目标。
	if got := normalizeDedupTarget("POST /api/auth HTTP/1.1\nContent-Type: json"); got != "" {
		t.Fatalf("缺 Host 头时不该提取出 target，实际 %q", got)
	}
	// 只有 Host 没有请求行：普通文本里的 Host: 不该被当目标。
	if got := normalizeDedupTarget("配置项 Host: a.example.com 用于回源"); got != "" {
		t.Fatalf("缺请求行时不该提取出 target，实际 %q", got)
	}
}
