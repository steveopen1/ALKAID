/**
 * use-file-intake.ts：composer 的文件「入口」统一处理——拖入 + 粘贴。
 *
 * 为什么单独抽 hook：对话页 composer 与任务会话 composer 是两套 JSX（一套共享组件、
 * 一套内联），但「怎么把文件送进来」的规则应当完全一致：拖入高亮、多文件、截图粘贴、
 * 拖拽计数防抖。抽出来后两边只挂同一组事件，不会某天改了一边忘另一边。
 *
 * 主要导出：
 *   - useFileIntake：返回 { dragging, intakeProps }
 *   - normalizePasteFiles：给截图/无名文件补一个不重名的文件名
 */
"use client";

import * as React from "react";

/** 剪贴板里的截图通常叫 image.png，多次粘贴会互相覆盖（后端按文件名落盘）。 */
function uniqueName(file: File): File {
  const generic = !file.name || file.name === "image.png" || file.name === "blob";
  if (!generic) return file;
  const rawExt = (file.type.split("/")[1] || "png").toLowerCase();
  const ext = rawExt === "jpeg" ? "jpg" : rawExt || "png";
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6);
  return new File([file], `paste-${stamp}-${rand}.${ext}`, { type: file.type, lastModified: Date.now() });
}

/**
 * normalizePasteFiles 从粘贴板里取出真正的文件（截图/文件管理器复制）。
 * 纯文本粘贴返回空数组，调用方据此决定是否放行默认行为。
 */
export function normalizePasteFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const out: File[] = [];
  if (data.files && data.files.length > 0) {
    for (const f of Array.from(data.files)) out.push(uniqueName(f));
  } else if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== "file") continue;
      const f = item.getAsFile();
      if (f) out.push(uniqueName(f));
    }
  }
  return out;
}

/** hasFiles 判断一次拖拽是否带文件（拖选文字也会触发 drag 事件，不能误拦）。 */
function hasFiles(data: DataTransfer | null): boolean {
  if (!data) return false;
  if (data.types && Array.from(data.types).includes("Files")) return true;
  return !!data.items && Array.from(data.items).some((i) => i.kind === "file");
}

export function useFileIntake({
  onFiles,
  disabled = false,
}: {
  /** 拿到文件后的落盘动作（通常就是原 file picker 的回调）。 */
  onFiles: (files: File[]) => void;
  /** 上传中/不可交互时挂起（禁用拖入与粘贴，避免并发上传）。 */
  disabled?: boolean;
}) {
  const [dragging, setDragging] = React.useState(false);
  // 拖拽进入子元素会连续触发 dragenter/dragleave，用计数器抵消抖动，
  // 否则鼠标在输入框上移动时高亮会疯狂闪。
  const depth = React.useRef(0);

  const reset = React.useCallback(() => {
    depth.current = 0;
    setDragging(false);
  }, []);

  const intakeProps = {
    onDragEnter: (e: React.DragEvent) => {
      if (disabled || !hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      depth.current += 1;
      setDragging(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (disabled || !hasFiles(e.dataTransfer)) return;
      // 必须阻止默认行为，否则浏览器会「在新标签页打开文件」而不是触发 drop。
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDragging(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (disabled) return;
      e.preventDefault();
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (disabled) return;
      const files = normalizePasteFiles(e.dataTransfer);
      // 无文件的拖拽（拖文字/拖链接）不拦，交给默认行为。
      if (!hasFiles(e.dataTransfer) && files.length === 0) {
        reset();
        return;
      }
      e.preventDefault();
      reset();
      if (files.length > 0) onFiles(files);
    },
    onPaste: (e: React.ClipboardEvent) => {
      if (disabled) return;
      const files = normalizePasteFiles(e.clipboardData);
      if (files.length === 0) return; // 纯文本走默认粘贴
      e.preventDefault();
      onFiles(files);
    },
  };

  return { dragging, intakeProps };
}
