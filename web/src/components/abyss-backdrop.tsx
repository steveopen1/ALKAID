/**
 * abyss-backdrop.tsx：Abyss 深空主题的全局氛围层。
 *
 * 一比一复刻 alkaid 的 `webapp/src/components/layout/AlkaidAmbientBackground.vue`。
 * 组成（自下而上）：
 *   1. pool-a / pool-b —— 两团模糊色光（右上品牌蓝、左下蓝紫）
 *   2. canvas 拓扑网格 —— 抖动点阵 + 邻接连线 + 枢纽节点（程序生成，不是贴图）
 *   3. vignette —— 四角压暗，把视线收回中间
 *
 * 为什么用 canvas 而不是 CSS：
 *   背景不是规则点阵，而是**带随机抖动的网络** —— 节点位置抖动 ±31% 格宽、
 *   连线按概率随机丢弃、12% 的节点是带外环的"枢纽"。CSS 渐变做不出这种不规则
 *   结构；而它又必须"看起来像图片但不是图片"，所以用 canvas 画。
 *
 * 性能约束（照抄 alkaid 的取舍）：
 *   - 节点数 ≈ (W/118)×(H/106)，1920×1080 下约 190 个；
 *   - 帧率上限 15fps —— 环境层是毛玻璃面板的**背板**，背板一动，合成器就得
 *     每帧重算下面所有 backdrop-filter 的模糊。漂移周期本来就是 60~100 秒，
 *     15fps 肉眼看不出差别，合成开销却减半；
 *   - DPR 上限 1.5（低对比纹理不需要 2x）；
 *   - 低端机 / prefers-reduced-motion → 只画一帧，不跑循环；
 *   - 页面隐藏即停。
 */
"use client";

import { useEffect, useRef } from "react";

interface MeshNode {
  x: number;
  y: number;
  bx: number;
  by: number;
  r: number;
  hub: boolean;
  ph: number;
  sp: number;
  amp: number;
}

interface MeshEdge {
  a: MeshNode;
  b: MeshNode;
}

/** 确定性伪随机：同一种子 ⇒ 同一构图，刷新不跳。与 alkaid 同实现、同种子。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 帧率上限：15fps。见文件头注释。 */
const FRAME_MS = 1000 / 15;
/** DPR 上限：1.5。 */
const MAX_DPR = 1.5;
/** 点阵底纹步长：60px 一颗。 */
const GRID_STEP = 60;
/** 与 alkaid 相同的建图种子 —— 同种子 ⇒ 同一张网。 */
const SEED = 20260406;

export function AbyssBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const lowPower = () => {
      const nav = navigator as Navigator & { deviceMemory?: number };
      const cores = nav.hardwareConcurrency ?? 8;
      const mem = nav.deviceMemory ?? 8;
      return cores <= 4 || mem <= 4;
    };
    const staticMode = lowPower() || reduce.matches;

    let ctx: CanvasRenderingContext2D | null = null;
    let nodes: MeshNode[] = [];
    let edges: MeshEdge[] = [];
    let raf = 0;
    let lastFrame = 0;
    let W = 0;
    let H = 0;

    const isDark = () => document.documentElement.classList.contains("dark");

    function build() {
      const rand = mulberry32(SEED);
      const cols = Math.max(8, Math.round(W / 118));
      const rows = Math.max(6, Math.round(H / 106));
      const cellW = W / cols;
      const cellH = H / rows;
      const grid: MeshNode[][] = [];
      for (let r = 0; r < rows; r++) {
        const row: MeshNode[] = [];
        for (let c = 0; c < cols; c++) {
          // 位置抖动 ±31% 格 —— 这是"网络"而不是"棋盘"的关键
          const x = c * cellW + (rand() - 0.5) * cellW * 0.62;
          const y = r * cellH + (rand() - 0.5) * cellH * 0.62;
          const hub = rand() < 0.12;
          row.push({
            x,
            y,
            bx: x,
            by: y,
            r: hub ? 2.1 : 1.25,
            hub,
            ph: rand() * Math.PI * 2,
            sp: 0.06 + rand() * 0.05, // 每秒 0.06~0.11 弧度 ⇒ 周期 60~100s
            amp: hub ? 7 : 4.5,
          });
        }
        grid.push(row);
      }
      nodes = grid.flat();
      edges = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const p = grid[r][c];
          // 右/下各 88%，两条对角稀疏 —— 太密会像方格纸
          if (c < cols - 1 && rand() > 0.12) edges.push({ a: p, b: grid[r][c + 1] });
          if (r < rows - 1 && rand() > 0.12) edges.push({ a: p, b: grid[r + 1][c] });
          if (c < cols - 1 && r < rows - 1 && rand() > 0.72) edges.push({ a: p, b: grid[r + 1][c + 1] });
          if (c > 0 && r < rows - 1 && rand() > 0.84) edges.push({ a: p, b: grid[r + 1][c - 1] });
        }
      }
    }

    const canvas: HTMLCanvasElement = el;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx = canvas.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      build();
      draw(0);
    }

    /** 画一帧；t = 秒（0 = 静止姿态）。配色照抄 alkaid 暗色档。 */
    function draw(t: number) {
      if (!ctx) return;
      const dark = isDark();
      ctx.clearRect(0, 0, W, H);

      const line = dark ? "rgba(120,170,255," : "rgba(22,119,255,";
      const dot = dark ? "rgba(150,195,255," : "rgba(22,119,255,";
      // 强度按**实测对比度**校准，不直接照抄源码数值。
      // alkaid 的画布按 DPR 1.5 渲染再缩回 CSS 尺寸，1px 线被抗锯齿柔化；
      // 我们在 1x 屏上画的是 1px 硬线，同样的 0.36 会显得强一倍多。
      // 实测（空白区亮度）：alkaid 线比底色高 ~6，我们原来高 ~15。
      // 按比例降到 0.45 倍后对齐。
      const lineA = dark ? 0.16 : 0.11;
      const dotA = dark ? 0.22 : 0.15;
      const gridDotA = dark ? 0.06 : 0.04;

      // 节点漂移：极慢正弦、幅度几像素 —— 看着像"活的"，不像在动
      for (const n of nodes) {
        if (t > 0) {
          n.x = n.bx + Math.sin(t * n.sp + n.ph) * n.amp;
          n.y = n.by + Math.cos(t * n.sp * 0.77 + n.ph) * n.amp;
        } else {
          n.x = n.bx;
          n.y = n.by;
        }
      }

      // 细点阵底纹
      ctx.fillStyle = `rgba(${dark ? "150,195,255" : "22,119,255"},${gridDotA.toFixed(3)})`;
      for (let gx = (W % GRID_STEP) / 2; gx < W; gx += GRID_STEP) {
        for (let gy = (H % GRID_STEP) / 2; gy < H; gy += GRID_STEP) {
          ctx.beginPath();
          ctx.arc(gx, gy, 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 连线
      ctx.lineWidth = 1;
      for (const e of edges) {
        ctx.strokeStyle = `${line}${(lineA * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
        ctx.stroke();
      }

      // 节点：枢纽更大更亮并带外环
      for (const n of nodes) {
        ctx.fillStyle = `${dot}${(n.hub ? dotA : dotA * 0.62).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fill();
        if (n.hub) {
          ctx.strokeStyle = `${dot}${(dotA * 0.3).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(n.x, n.y, 5.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    function loop(now: number) {
      raf = requestAnimationFrame(loop);
      if (now - lastFrame < FRAME_MS) return;
      lastFrame = now;
      draw(now / 1000);
    }
    function startLoop() {
      if (staticMode || raf) return;
      lastFrame = 0;
      raf = requestAnimationFrame(loop);
    }
    function stopLoop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }

    let resizeTimer = 0;
    const onResize = () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = 0;
        resize();
      }, 160);
    };
    const onVisibility = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };
    // 主题切换要重画（网格配色随亮暗变）
    const themeObserver = new MutationObserver(() => draw(0));

    resize();
    if (!staticMode) startLoop();
    window.addEventListener("resize", onResize, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    return () => {
      stopLoop();
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      themeObserver.disconnect();
      if (resizeTimer) window.clearTimeout(resizeTimer);
    };
  }, []);

  return (
    <div className="abyss-backdrop" aria-hidden="true">
      <div className="abyss-backdrop__pool abyss-backdrop__pool--a" />
      <div className="abyss-backdrop__pool abyss-backdrop__pool--b" />
      <canvas ref={canvasRef} className="abyss-backdrop__canvas" />
      <div className="abyss-backdrop__vignette" />
    </div>
  );
}
