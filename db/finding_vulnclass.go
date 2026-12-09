// finding_vulnclass.go：漏洞类别的受控词表 —— DB 写入侧的兜底归一。
//
// 为什么词表的**数据**在 db 包、**提示词渲染**在 agent 包：
// DB 层不能 import agent（agent 依赖 db，会成环）。所以这里放纯数据与归一逻辑，
// agent 包的 vulnclass.go 引用它们来渲染提示词。两边共享同一份词表，不会漂移。
//
// 为什么必须归一：vulnclass 同时是去重键的第一段、派发判断的输入、前端筛选的
// 维度。自由文本会让这四件事全部失准。真实数据里已出现中文值「获取目标权限」。
package db

import (
	"strings"
)

// VulnClasses 是合法漏洞类别。**顺序即前端展示顺序**。
var VulnClasses = []string{
	"sqli", "xss", "ssrf", "xxe", "rce", "deserialization", "path_traversal", "file_upload",
	"unauthorized_api", "logic_flaw", "weak_credential", "info_leak",
	"getshell", "webshell", "reverse_shell",
	"privesc",
	"other",
}

// VulnClassSet 是 VulnClasses 的集合形式。
var VulnClassSet = func() map[string]bool {
	m := make(map[string]bool, len(VulnClasses))
	for _, c := range VulnClasses {
		m[c] = true
	}
	return m
}()

// vulnClassAliases 把历史脏数据与常见变体映射到词表值。
//
// 真实数据里出现过的非词表值：「获取目标权限」（7 条）。它是模型对 foothold 档的
// 误读——语义上等价于 privesc。归到 privesc 而非 getshell：getshell 要求
// 「WebShell 可连接或会话上线」的实证，这批 finding 未必达到；归 privesc
// 不会误触发派发判据。
var vulnClassAliases = map[string]string{
	"获取目标权限": "privesc", "获取权限": "privesc", "提权": "privesc",
	// 中文全称：模型偶尔会直接用中文写类别（测试与真实数据都出现过）。
	// 归一到对应词表值，而不是落 other —— 落 other 会让分类统计失真。
	"sql注入":             "sqli",
	"sql 注入":            "sqli",
	"跨站脚本":              "xss",
	"xss漏洞":             "xss",
	"服务端请求伪造":           "ssrf",
	"远程命令执行":            "rce",
	"命令执行":              "rce",
	"代码执行":              "rce",
	"反序列化":              "deserialization",
	"任意文件上传":            "file_upload",
	"文件上传":              "file_upload",
	"路径穿越":              "path_traversal",
	"任意文件读取":            "path_traversal",
	"信息泄露":              "info_leak",
	"未授权访问":             "unauthorized_api",
	"未授权接口":             "unauthorized_api",
	"越权":                "logic_flaw",
	"逻辑缺陷":              "logic_flaw",
	"业务逻辑漏洞":            "logic_flaw",
	"弱口令":               "weak_credential",
	"默认口令":              "weak_credential",
	"权限提升":              "privesc",
	"command_injection": "rce", "cmd_injection": "rce", "code_execution": "rce",
	"sql_injection": "sqli", "cross_site_scripting": "xss",
	"csrf": "logic_flaw", "idor": "logic_flaw", "bola": "logic_flaw", "bfla": "logic_flaw",
	"broken_access_control": "logic_flaw", "improper_access_control": "logic_flaw",
	"authentication_bypass": "logic_flaw", "auth_bypass": "logic_flaw",
	"authorization_bypass": "logic_flaw",
	"info_disclosure":      "info_leak", "information_disclosure": "info_leak",
	"data_leak": "info_leak", "sensitive_data_exposure": "info_leak",
	"unauth_api": "unauthorized_api", "unauthenticated_api": "unauthorized_api",
	"unauth_access":         "unauthorized_api",
	"arbitrary_file_upload": "file_upload", "unrestricted_upload": "file_upload",
	"file_read": "path_traversal", "arbitrary_file_read": "path_traversal",
	"lfi": "path_traversal", "directory_traversal": "path_traversal",
	"weak_password": "weak_credential", "default_credential": "weak_credential",
	"hardcoded_credential": "weak_credential", "hardcoded_secret": "weak_credential",
	"default_password":     "weak_credential",
	"privilege_escalation": "privesc",
	"get_shell":            "getshell",
	"webshell_upload":      "webshell",
}

// NormalizeVulnClass 把任意输入归一成词表内的值。
//
// 归一顺序：小写去空格 → 词表直命中 → 别名 → 包含匹配 → other。
// **永远不返回空**：空值会让去重键失效（findingDedupKey 直接返回 ""），
// 落 other 至少还能按「其他」归类。
func NormalizeVulnClass(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return "other"
	}
	if VulnClassSet[s] {
		return s
	}
	if alias, ok := vulnClassAliases[s]; ok {
		return alias
	}
	for k, v := range vulnClassAliases {
		if strings.ToLower(k) == s {
			return v
		}
	}
	// 包含匹配：处理 sqli_blind / xss_stored / rce_via_upload 这类带后缀的写法。
	// 具体类在前，避免 file_upload_rce 被 rce 抢先（file_upload 更准确）。
	for _, specific := range []string{
		"webshell", "reverse_shell", "getshell", "deserialization",
		"path_traversal", "file_upload", "unauthorized_api", "weak_credential", "privesc",
	} {
		if containsVulnToken(s, specific) {
			return specific
		}
	}
	for _, generic := range []string{"sqli", "xss", "ssrf", "xxe", "rce", "logic_flaw", "info_leak"} {
		if containsVulnToken(s, generic) {
			return generic
		}
	}
	return "other"
}

// ── 漏洞标题规范化 ──

// NormalizeFindingTitle 清洗漏洞标题。
//
// 只做**去噪与截断**，不做格式拼接 —— "xxx系统-存在xxx-可导致xxx" 这种三段式
// 由模型按提示词填写（见 agent 侧 FindingTitlePromptBlock），服务端不走模板拼装：
// 模板拼出来的标题在语义不匹配时会很别扭（比如没有影响面时强行留空段），
// 且模型对"这段该怎么表述"的判断比固定模板准确。
//
// 清洗目标（都是真实数据里出现过的问题）：
//  1. 去掉括号里的内部标记 —— 「（来源链完整版，取代 finding #224）」这类是
//     给系统看的溯源信息，不该出现在给人看的标题里。
//  2. 去掉尾部的「/ 取代 #xxx」「/ 来源链完整版」等补充说明。
//  3. 折叠多余空白。
//  4. 超长截断到 120 字（保留语义完整性，在标点处断）。
func NormalizeFindingTitle(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	s = stripInternalTitleMarkers(s)
	s = strings.Join(strings.Fields(s), " ")
	return truncateTitle(s, 120)
}

// internalTitlePatterns 是要从标题里剥掉的内部标记片段。
// 用「包含即剥离整个括号」的策略，避免只删一半留下残句。
var internalTitleMarkers = []string{
	"来源链完整版", "取代 finding", "取代 #", "取代find", "来源链",
	"finding #", "fact#", "fact #", "节点 #", "node #",
	"（重复）", "(重复)", "（已合并）", "(已合并)",
}

func stripInternalTitleMarkers(s string) string {
	// 单趟左→右扫描：命中的括号整段丢弃，不命中的原样保留并跳过。
	//
	// 修复一个会卡死进程的死循环：旧实现在「第一个括号没有内部标记、后面还有括号」
	// 时把 s 原样拼回去再 continue，下一轮又扫到同一个括号、又原样拼回，永远出不去。
	// 这条路径在 report_finding 的事务里（RecordFindingTx），一旦卡住就是挂着 PG
	// 事务的永久 goroutine。真实数据 16 条标题含 ≥2 个括号，其中 4 条直接命中。
	s = stripMarkedParens(s, "（", "）")
	s = stripMarkedParens(s, "(", ")")
	// 再处理不带括号的尾部残留："/ 取代 #123"、"、取代 #123" 等。
	for _, sep := range []string{" / ", "、", "，", ", "} {
		for {
			idx := strings.Index(s, sep)
			if idx < 0 {
				break
			}
			tail := s[idx+len(sep):]
			if !hasMarkerPrefix(tail) {
				break
			}
			s = s[:idx]
		}
	}
	return strings.TrimSpace(s)
}

// stripMarkedParens 单趟扫描并删除「括号内含内部标记」的整段；其余括号原样保留。
func stripMarkedParens(s, open, closeCh string) string {
	var b strings.Builder
	i := 0
	for {
		relStart := strings.Index(s[i:], open)
		if relStart < 0 {
			b.WriteString(s[i:])
			return b.String()
		}
		start := i + relStart
		relClose := strings.Index(s[start:], closeCh)
		if relClose < 0 {
			b.WriteString(s[i:])
			return b.String()
		}
		end := start + relClose + len(closeCh)
		b.WriteString(s[i:start])
		segment := s[start:end]
		if !hasInternalTitleMarker(segment) {
			b.WriteString(segment)
		}
		i = end
	}
}

func hasInternalTitleMarker(segment string) bool {
	for _, m := range internalTitleMarkers {
		if strings.Contains(segment, m) {
			return true
		}
	}
	return false
}

func hasMarkerPrefix(tail string) bool {
	for _, m := range internalTitleMarkers {
		if strings.HasPrefix(tail, m) {
			return true
		}
	}
	return false
}

// truncateTitle 按字符截断并在标点处收尾。
func truncateTitle(s string, max int) string {
	rs := []rune(s)
	if len(rs) <= max {
		return s
	}
	cut := rs[:max]
	// 回退到最近的标点，避免把词切断。
	for i := len(cut) - 1; i > max/2; i-- {
		switch cut[i] {
		case '，', '、', '；', ',', ';', ' ':
			return strings.TrimRight(string(cut[:i]), " ，、；,;") + "…"
		}
	}
	return string(cut) + "…"
}

// VulnClassLabelOf 返回漏洞类别的中文标签；未知值原样返回（不退化成空）。
func VulnClassLabelOf(class string) string {
	if label, ok := VulnClassLabels[class]; ok {
		return label
	}
	return class
}

// VulnClassLabels 是类别 → 中文标签。与前端 lib/status 的同名映射保持一致。
var VulnClassLabels = map[string]string{
	"sqli":             "SQL 注入",
	"xss":              "跨站脚本",
	"ssrf":             "服务端请求伪造",
	"xxe":              "XML 外部实体",
	"rce":              "远程命令执行",
	"deserialization":  "反序列化",
	"path_traversal":   "路径穿越",
	"file_upload":      "任意文件上传",
	"unauthorized_api": "未授权访问",
	"logic_flaw":       "逻辑缺陷/越权",
	"weak_credential":  "弱口令/硬编码凭据",
	"info_leak":        "信息泄露",
	"getshell":         "GetShell",
	"webshell":         "WebShell",
	"reverse_shell":    "反弹 Shell",
	"privesc":          "权限提升",
	"other":            "其他",
}

// containsVulnToken 判断 token 是否以「独立词」形式出现：前后不紧邻字母/数字。
// 裸 strings.Contains 会把 forced_browsing（目录遍历）、source_code_disclosure、
// resource_exhaustion 里的 "rce" 子串误判成「远程命令执行」（实测复现）。
// s 已小写，只需考虑小写字母与数字。
func containsVulnToken(s, token string) bool {
	idx := 0
	for {
		rel := strings.Index(s[idx:], token)
		if rel < 0 {
			return false
		}
		start := idx + rel
		end := start + len(token)
		beforeOK := start == 0 || !isVulnWordByte(s[start-1])
		afterOK := end >= len(s) || !isVulnWordByte(s[end])
		if beforeOK && afterOK {
			return true
		}
		idx = start + 1
	}
}

func isVulnWordByte(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9')
}
