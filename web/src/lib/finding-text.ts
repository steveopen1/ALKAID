/**
 * finding-text.ts：漏洞标题/摘要的展示清洗（前端）。
 *
 * 为什么前端还要洗一遍：后端 NormalizeFindingTitle 只作用于**新写入**的数据，
 * 历史 finding 里仍然留着「（来源链完整版，取代 finding #237）」「本条为 finding
 * #237 的来源链完整版，取代该条，……」这类给系统看的溯源标记。它们在列表里
 * 非常扎眼 —— 一眼就能看出这是内部工具的原始数据，而不是交付给客户的产品。
 *
 * 清洗只做**去噪**，不改语义：剥掉内部编号/来源链标记、折叠空白、超长截断。
 * 与后端 db.NormalizeFindingTitle 的规则保持一致（两边都改要同步）。
 */

const INTERNAL_MARKERS = [
  "来源链完整版",
  "取代 finding",
  "取代find",
  "取代 #",
  "来源链",
  "finding #",
  "fact#",
  "fact #",
  "节点 #",
  "node #",
  "（重复）",
  "(重复)",
  "（已合并）",
  "(已合并)",
];

function hasMarker(s: string): boolean {
  return INTERNAL_MARKERS.some((m) => s.includes(m));
}

/** 删除「含内部标记」的括号段（中文/英文括号都处理）。 */
function stripBracketMarkers(input: string): string {
  let s = input;
  for (const [open, close] of [
    ["（", "）"],
    ["(", ")"],
  ] as const) {
    let cursor = 0;
    while (cursor < s.length) {
      const start = s.indexOf(open, cursor);
      if (start < 0) break;
      const end = s.indexOf(close, start);
      if (end < 0) break;
      const inner = s.slice(start, end + close.length);
      if (hasMarker(inner)) {
        s = s.slice(0, start) + s.slice(end + close.length);
        cursor = start;
      } else {
        cursor = end + close.length;
      }
    }
  }
  return s;
}

/** 去掉尾部「/ 取代 #123」「、来源链完整版」之类不带括号的残留。 */
function stripTrailingMarkers(input: string): string {
  let s = input;
  for (const sep of [" / ", "、", "，", ", "]) {
    for (;;) {
      const idx = s.indexOf(sep);
      if (idx < 0) break;
      const tail = s.slice(idx + sep.length);
      if (!INTERNAL_MARKERS.some((m) => tail.startsWith(m))) break;
      s = s.slice(0, idx);
    }
  }
  return s;
}

function truncate(s: string, max: number): string {
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  const cut = chars.slice(0, max).join("");
  // 尽量在标点处收尾，避免把词切断。
  for (let i = cut.length - 1; i > max / 2; i--) {
    if ("，、；,; ".includes(cut[i])) return `${cut.slice(0, i).replace(/[，、；,;\s]+$/, "")}…`;
  }
  return `${cut}…`;
}

/** 漏洞标题：去内部标记 + 折叠空白 + 截断。 */
export function cleanFindingTitle(raw?: string | null): string {
  if (!raw) return "";
  let s = raw.trim();
  if (!s) return "";
  s = stripBracketMarkers(s);
  s = stripTrailingMarkers(s);
  s = s.replace(/\s+/g, " ").trim();
  return truncate(s, 120);
}

/** 漏洞摘要/描述：额外去掉「本条为 finding #N 的来源链完整版，取代该条，」前缀。 */
export function cleanFindingText(raw?: string | null): string {
  if (!raw) return "";
  let s = raw.trim();
  s = s.replace(/^本条为\s*finding\s*#\d+\s*的来源链完整版[，,]\s*取代该条[，,]?\s*/i, "");
  return cleanFindingTitle(s);
}
