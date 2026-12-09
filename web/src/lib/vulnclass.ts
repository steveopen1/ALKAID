// vulnclass.ts：漏洞类别枚举与中文标签 —— 与后端 db/finding_vulnclass.go 保持一致。
//
// 为什么前后端各存一份而不是走接口：这是**受控枚举**，不是业务数据；多一次接口
// 调用只为拿 17 个常量不划算。两边改动必须同步 —— 后端词表增删时这里要跟进
// （反过来也一样）。列表顺序即前端筛选器的展示顺序。

export const VULN_CLASSES = [
  "sqli",
  "xss",
  "ssrf",
  "xxe",
  "rce",
  "deserialization",
  "path_traversal",
  "file_upload",
  "unauthorized_api",
  "logic_flaw",
  "weak_credential",
  "info_leak",
  "getshell",
  "webshell",
  "reverse_shell",
  "privesc",
  "other",
] as const;

export type VulnClass = (typeof VULN_CLASSES)[number];

export const VULN_CLASS_LABELS: Record<string, string> = {
  sqli: "SQL 注入",
  xss: "跨站脚本",
  ssrf: "服务端请求伪造",
  xxe: "XML 外部实体",
  rce: "远程命令执行",
  deserialization: "反序列化",
  path_traversal: "路径穿越",
  file_upload: "任意文件上传",
  unauthorized_api: "未授权访问",
  logic_flaw: "逻辑缺陷/越权",
  weak_credential: "弱口令/硬编码凭据",
  info_leak: "信息泄露",
  getshell: "GetShell",
  webshell: "WebShell",
  reverse_shell: "反弹 Shell",
  privesc: "权限提升",
  other: "其他",
};

/** 下拉选项：[[key, 中文标签], ...]，顺序与 VULN_CLASSES 一致。 */
export const VULN_CLASS_OPTIONS: ReadonlyArray<readonly [string, string]> = VULN_CLASSES.map(
  (key) => [key, VULN_CLASS_LABELS[key] ?? key] as const,
);

// vulnClassLabel 返回中文标签；未知值原样返回（不显示空白，便于发现脏数据）。
export function vulnClassLabel(key: string): string {
  return VULN_CLASS_LABELS[key] ?? key;
}
