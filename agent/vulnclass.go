// vulnclass.go：漏洞类别的受控词表 —— 唯一真源。
// 主要函数/类型：
//   - VulnClasses / VulnClassSet：合法类别枚举。
//   - NormalizeVulnClass：把任意输入归一成词表内的值（含历史脏数据映射）。
//   - VulnClassPromptBlock：给 planner/worker 的完整词表说明。
//
// 为什么必须受控：vulnclass 同时是四个地方的输入 ——
//  1. 去重键（db/finding_dedup.go 的第一段：vulnclass 为空则整条跳过去重）
//  2. planner 派发判断（execution_mode 的 foothold 档只看 getshell/webshell/reverse_shell）
//  3. 前端分类展示（自由文本无法做筛选与统计）
//  4. 报告分组
//
// 它一旦是自由文本，上面四条全部失准。真实数据里已经出现过中文值「获取目标权限」，
// 说明工具描述里那句「按系统提示词的词表填写」指向了一个**根本不存在的词表**。
package agent

import (
	"strings"

	"artex/db"
)

// 词表数据与归一逻辑在 db 包（DB 层不能 import agent，否则成环）。
// 这里只保留提示词渲染与展示标签，两边共享同一份词表。
var (
	VulnClasses        = db.VulnClasses
	NormalizeVulnClass = db.NormalizeVulnClass
)

// VulnClassLabel 是给前端显示的中文名。
var VulnClassLabel = map[string]string{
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

// VulnClassPromptBlock 渲染给 worker 的完整词表说明。
//
// 之前工具描述里写「按系统提示词的 vulnclass 词表填写」，但那个词表**不存在** ——
// 模型只能从描述里的几个示例猜，于是出现了「获取目标权限」这种中文自由值。
// 这段是补上那个缺失的词表。
func VulnClassPromptBlock() string {
	var b strings.Builder
	b.WriteString("\n\n【漏洞类别 vulnclass（受控词表，report_finding 必填）】\n")
	b.WriteString("只能从下列值中选一个（小写蛇形），不要自造、不要用中文：\n")
	for _, c := range VulnClasses {
		b.WriteString("- ")
		b.WriteString(c)
		if label, ok := VulnClassLabel[c]; ok {
			b.WriteString("（")
			b.WriteString(label)
			b.WriteString("）")
		}
		b.WriteString("\n")
	}
	b.WriteString(`
选值纪律：
- 以**已验证的实际利用方式**为准，不按「可能造成的影响」猜。例如文件上传能执行命令，
  但如果没有拿到 WebShell 会话，仍是 file_upload 而不是 webshell。
- getshell / webshell / reverse_shell 是**立足点类**，要求有实证（WebShell 可连接并执行、
  或反弹/C2 会话实际上线）。仅 RCE 回显、仅上传成功、仅理论可行都不算。
- 拿不准或不属于任何一类时用 other，不要硬套。
`)
	return b.String()
}

// FindingTitlePromptBlock 是漏洞标题的格式规范。
//
// 为什么用提示词而不是模板拼装：三段式（系统-存在-漏洞-可导致-影响）在匹配的
// 语义下很清晰，但强行模板化会在「没有说话的影响面」时留下空洞的段落。
// 交给模型按语义判断更自然，服务端只做清洗与截断（见 db.NormalizeFindingTitle）。
//
// 真实数据里的问题形态（这段规范就是为了治它们）：
//
//	"私有制品库 Nexus Repository Manager 3.35.0-02 免鉴权暴露，供应链级源码与
//	 硬编码生产凭据泄露（来源链完整版，取代 finding #224）"
//	→ 100+ 字、塞内部编号、没有统一结构
const FindingTitlePromptBlock = `

**漏洞标题（report_finding 的 name 字段）写法**：
固定三段式，用「-」连接：

    {哪个系统/资产}-存在{什么漏洞}-可导致{什么后果}

- 第一段：**可识别的目标**。用域名/系统名/主机（如 "招采平台 pms.wxajtz.com"）。
  多资产同源漏洞可归纳为 "招采平台（3 个子域）"。
- 第二段：**具体漏洞**。写清触发点与实际利用方式（如 "JWT 签名密钥硬编码"、
  "Nexus 3.35.0 免鉴权访问"）。
- 第三段：**可验证的后果**。拿不到实证后果时**整段省略**，不要写
  "可导致未知影响""可能导致风险"这类空话。
- 全文控制在 **60 字以内**，不堆栈、不重复。
- **绝对不要**在标题里写内部编号（finding #xxx / 取代 #xxx / 来源链完整版）——
  那是溯源信息，系统另有字段记录。
`
