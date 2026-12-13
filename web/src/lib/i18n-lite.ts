// i18n-lite.ts：前端局部页面的中文文案表（知识库 / 发现 / 通用）。
//
// 前端整体是单语（中文）实现，没有引入 i18next；这两页从  移植过来
// 时带了 i18next 调用，这里用一张本地表承接同样的 key，保持零新增依赖。
//

const COMMON: Record<string, string> = {
  cancel: "取消",
  save: "保存",
  saving: "保存中…",
};

const FINDINGS: Record<string, string> = {
  chooseFile: "或选择文件",
  colName: "漏洞名称",
  colSeverity: "严重度",
  colTarget: "目标",
  copied: "已复制到剪贴板",
  copyFailed: "复制失败",
  copyReport: "复制",
  cvss: "CVSS",
  deleteShot: "删除截图",
  descLabel: "描述",
  edit: "编辑",
  evidence: "证据",
  evidenceShots: "证据截图",
  jumpTraffic: "查看流量包",
  jumpTrafficHint: "在新标签页打开该请求的真实流量包（便于截图）",
  linkedTraffic: "关联流量",
  module: "所属模块",
  pasteOrDrop: "粘贴 / 拖拽截图",
  rawEvidence: "原始证据 / PoC（来源）",
  remediation: "修复建议",
  reproEntry: "入口点",
  reproOverviewShots: "概览 / 其它证据截图",
  reproPrereq: "前置条件",
  reproProvenance: "来源",
  reproResponse: "响应",
  reproStep: "步骤",
  riskAnalysis: "风险分析",
  saved: "已保存",
  shotCaption: "图注（如：步骤2 OTP 绕过响应）",
  statusLabel: "状态",
  testProcess: "测试过程",
  unlinkTraffic: "解除关联",
  uploadShot: "上传截图",
  uploadingShot: "上传中…",
};

const TABLES: Record<string, Record<string, string>> = {
  findings: FINDINGS,
  common: COMMON,
};

/**
 * t 取文案：key 形如 "reports.title"。
 * 缺失的键原样返回（便于发现遗漏），不做抛错——UI 文案不该让页面挂掉。
 */
export function t(key: string): string {
  const dot = key.indexOf(".");
  if (dot < 0) return key;
  const table = TABLES[key.slice(0, dot)];
  if (!table) return key;
  const value = table[key.slice(dot + 1)];
  return value ?? key;
}

/**
 * ti 取文案并做 {var} 插值：ti("reports.genFailed", { msg: "…" })。
 */
export function ti(key: string, vars: Record<string, string | number>): string {
  let out = t(key);
  for (const [name, value] of Object.entries(vars)) {
    out = out.replaceAll(`{{${name}}}`, String(value));
  }
  return out;
}
