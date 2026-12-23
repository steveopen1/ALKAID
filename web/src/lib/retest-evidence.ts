/**
 * retest-evidence.ts：把复测证据 Markdown 解析成可读的“复测报告”结构。
 *
 * 复测证据由 Agent 以 Markdown 保存，常见结构是：
 *   ## 复测环境 / 实际步骤与观察 / 结论依据
 *   ### 1) ... / 2) ...   （步骤）
 * 这里只做展示层分组，不改原文、不回写数据库；代码块（```）里的 Wireshark /
 * OpenSSL / MAC 文本可能以 # 开头，不能误识别为标题。
 */

export interface RetestEvidenceStep {
  title: string;
  body: string;
}

export interface RetestEvidenceSection {
  title: string;
  body: string;
  steps: RetestEvidenceStep[];
}

export interface RetestEvidenceDocument {
  title: string;
  intro: string;
  sections: RetestEvidenceSection[];
}

type MutableSection = { title: string; lines: string[]; steps: { title: string; lines: string[] }[] };

export function parseRetestEvidence(raw: string): RetestEvidenceDocument {
  const lines = (raw ?? "").replace(/\r\n/g, "\n").split("\n");
  let title = "";
  const intro: string[] = [];
  const sections: MutableSection[] = [];
  let current: MutableSection | null = null;
  let currentStep: { title: string; lines: string[] } | null = null;
  let inFence = false;
  let fenceMarker = "";
  let seenContent = false;

  const append = (line: string) => {
    if (line.trim()) seenContent = true;
    if (currentStep) currentStep.lines.push(line);
    else if (current) current.lines.push(line);
    else intro.push(line);
  };

  for (const line of lines) {
    const fence = line.match(/^\s*(```|~~~)/);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fence[1];
      } else if (fence[1] === fenceMarker) {
        inFence = false;
      }
      append(line);
      continue;
    }
    if (!inFence) {
      const heading = line.match(/^(#{1,3})\s+(.+?)\s*$/);
      if (heading) {
        const level = heading[1].length;
        const text = heading[2].replace(/\s+#+\s*$/, "").trim();
        if (level === 1 && !title && !seenContent) {
          title = text;
          continue;
        }
        if (level <= 2) {
          current = { title: text, lines: [], steps: [] };
          sections.push(current);
          currentStep = null;
          continue;
        }
        if (level === 3) {
          if (!current) {
            current = { title: "", lines: [], steps: [] };
            sections.push(current);
          }
          currentStep = { title: text, lines: [] };
          current.steps.push(currentStep);
          continue;
        }
      }
    }
    append(line);
  }

  return {
    title,
    intro: intro.join("\n").trim(),
    sections: sections.map((section) => ({
      title: section.title,
      body: section.lines.join("\n").trim(),
      steps: section.steps.map((step) => ({ title: step.title, body: step.lines.join("\n").trim() })),
    })),
  };
}

/** 标题只用于纯文本卡片标题；去掉行内代码/强调标记，正文仍交给 Markdown 渲染。 */
export function plainEvidenceHeading(text: string): string {
  return (text ?? "").replace(/`/g, "").replace(/\*\*/g, "").replace(/__/g, "").trim();
}
