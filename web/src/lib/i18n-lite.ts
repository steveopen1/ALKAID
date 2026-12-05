// i18n-lite.ts：前端局部页面的中文文案表（知识库 / 发现 / 通用）。
//
// artex-ld 前端整体是单语（中文）实现，没有引入 i18next；这两页从 AntiFox 移植过来
// 时带了 i18next 调用，这里用一张本地表承接同样的 key，保持零新增依赖。
//
// 键名沿用 AntiFox 的 knowledge.* / findings.* / common.* 命名，便于与上游对照。

const KNOWLEDGE: Record<string, string> = {
  title: "知识库",
  subtitle: "两层 RAG：全局通用知识 + 任务专属背景，供 Agent 执行时自动检索注入。",
  statusSemantic: "语义检索就绪",
  statusKeyword: "关键词模式",
  statusVectorOff: "pgvector 不可用",
  docsGlobal: "全局文档",
  docsTask: "任务文档",
  searchTitle: "检索预览",
  searchHint: "输入自然语言问题，预览 Agent 会检索到的知识（语义或关键词）。",
  searchPlaceholder: "例如：无回显的注入怎么检测",
  searchBtn: "检索",
  mode: "模式",
  noHits: "未找到相关内容",
  score: "相似度",
  docsTitle: "知识文档",
  docsHint: "全局库长期积累；任务库随任务上传（授权书/评分规则/范围/检查项）。",
  scopeAll: "全部",
  scopeGlobal: "全局库",
  scopeTask: "任务库",
  scopeLabel: "知识范围",
  taskLabel: "归属任务",
  taskPlaceholder: "选择运行任务",
  pickTaskFirst: "请先选择要归属的运行任务",
  newDoc: "新建文档",
  upload: "上传文件",
  colTitle: "标题",
  colCategory: "分类",
  colScope: "层级",
  colChunks: "分块",
  colSize: "大小",
  scopeGlobalBadge: "全局",
  scopeTaskBadge: "任务",
  indexedNo: "未索引",
  empty: "知识库暂无文档",
  editDoc: "编辑文档",
  docCategory: "分类",
  docCategoryPlaceholder: "如 SQL注入 / 授权文件",
  docTitle: "标题",
  docContent: "内容",
  cancel: "取消",
  save: "保存",
  saved: "已保存",
  deleted: "已删除",
  deleteConfirm: "确认删除该文档？其向量分块一并删除。",
  titleRequired: "标题不能为空",
  uploadTitle: "上传文档",
  uploadFile: "选择文件",
  uploadFormats: "支持 .md / .txt / .csv / .json / .docx / .pdf",
  uploadDone: "上传成功",
  configTitle: "Embedder 配置",
  configHint: "OpenAI 兼容 embeddings 端点（智谱/硅基流动/OpenAI/Ollama）。不配置则用关键词检索。",
  enableSemantic: "启用语义检索",
  baseUrl: "端点 Base URL",
  model: "模型",
  apiKey: "API Key",
  apiKeyHint: "留空保留现有",
  dim: "维度",
  testBtn: "测试连通",
  testOk: "连通成功，维度 {{dim}}",
  reindexBtn: "重建索引",
  reindexDone: "已重建 {{n}} 篇",
  keySet: "已配置 API Key",
  keyMissing: "未配置 API Key",
  logsTitle: "检索日志",
  logQuery: "查询",
  logMode: "模式",
  logHits: "命中",
  logAgent: "调用方",
  logsEmpty: "暂无检索记录",
};
const COMMON: Record<string, string> = {
  cancel: "取消",
  save: "保存",
  saving: "保存中…",
};

const FINDINGS: Record<string, string> = {
  aiAnalyze: "AI 分析",
  analyzeDone: "AI 分析完成",
  analyzeHint: "点击「AI 分析」将证据改写为结构化漏洞数据（名称 / CVSS / 影响 / 修复建议），可编辑并被报告复用。",
  analyzing: "分析中…",
  analyzingHint: "AI 分析在后台进行，可能需要一两分钟，完成后会自动更新。",
  autoEnriching: "已确认，正在自动富化…",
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
  reanalyze: "重新分析",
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
  knowledge: KNOWLEDGE,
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
