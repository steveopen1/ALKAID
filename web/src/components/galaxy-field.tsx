/**
 * galaxy-field.tsx：实时攻击大屏的星系场（Canvas 2D 软件渲染）。
 *
 * 星系生成算法移植自 three.js 社区最成熟的「螺旋星系生成器」演示
 * （three.js journey / galaxy generator，MIT）：
 *   - 对数螺旋 + 多旋臂 + 幂次随机扰动生成盘面星场
 *   - 中心核球单独采样，暖色、密集、有体积感
 *   - 差速自转：内圈角速度大于外圈，模拟真实星系的缠绕
 *   - 加法混合（"lighter"）叠出星云与核球辉光
 *
 * 为什么用 Canvas 2D 而不是 WebGL：
 *   这个页面是给投屏 / 瘦客户端看的，很多环境（远程桌面、无独显的会议室盒子、
 *   浏览器关闭硬件加速）拿不到 WebGL 上下文，或者几十帧后就丢上下文。粒子星系的
 *   本质是「大量带颜色的点」，2D 画布做加法混合同样能叠出星光，而且到处都跑得动。
 *
 * 渲染管线：
 *   1. 每颗星预存 (半径, 基准角, 高度, 颜色, 亮度, 尺寸, 闪烁相位)；
 *   2. 每帧按差速自转求盘面坐标，乘星系倾角矩阵，平移到星系位置；
 *   3. 透视投影到屏幕，按深度衰减后画 1~3px 的星点；
 *   4. 星云 / 核球用预渲染的径向渐变贴图，同样加法混合。
 *
 * 交互：拖拽环绕、滚轮缩放；点击星系（屏幕空间最近命中）选中并推近相机，
 * 其余星系变暗。标签是普通 DOM，每帧跟随投影位置。
 */
"use client";

import * as React from "react";

export type GalaxyItem = {
  id: string;
  label: string;
  status: string;
  hue: string;
  findings: number;
  /** 项目内的资产名（点进星系后变成行星）。 */
  assets: string[];
  /** 运行中的意图数（决定是否叠加实时攻击特效）。 */
  running: number;
  /**
   * 项目规模分（0..1）：由资产数、运行时长、意图数、事实数、发现数综合计算。
   * 决定星系的视觉大小——真实系统里项目体量差别很大，不该每颗都一样大。
   */
  scale: number;
  /** 参与计算的原始指标，详情面板展示用。 */
  stats: { assets: number; intents: number; facts: number; findings: number; hours: number };
  /**
   * 运行中意图的探索价值分（0..100）。
   *
   * 用于把「哪条方向最值钱」可视化到行星上：分值越高 → 行星越亮、轨道越靠内。
   * 没有分值时传空数组，行星按默认亮度渲染（不能因为评分没跑就让画面变暗）。
   */
  intentScores: number[];
};

const STATUS_LABEL: Record<string, string> = {
  running: "运行中",
  paused: "已暂停",
  done: "已完成",
  failed: "失败",
  timeout: "已超时",
  stopped: "已停止",
  archived: "已归档",
};

const STATUS_DOT: Record<string, string> = {
  running: "#34d399",
  paused: "#fbbf24",
  failed: "#fb7185",
  timeout: "#fb7185",
};

const PALETTE = [
  "#7dd3fc",
  "#a78bfa",
  "#5eead4",
  "#fca5a5",
  "#fcd34d",
  "#93c5fd",
  "#f0abfc",
  "#86efac",
  "#fda4af",
  "#c4b5fd",
];

/** 确定性伪随机：同一项目每次刷新得到同一片星空，不会「跳」。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const n = Number.parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/* ------------------------------------------------------------------ */
/* 数据模型                                                            */
/* ------------------------------------------------------------------ */

type Star = {
  /** 盘面半径。 */
  r: number;
  /** 基准角（旋臂相位）。 */
  angle: number;
  /** 盘面高度。 */
  y: number;
  cr: number;
  cg: number;
  cb: number;
  size: number;
  twinkle: number;
};

type Cloud = {
  x: number;
  z: number;
  y: number;
  scale: number;
  rotation: number;
  alpha: number;
  tex: number;
};

/** 星系内的一颗行星：资产在盘面上的投影。 */
type Planet = {
  /** 轨道半径（星系本地单位）。 */
  r: number;
  /** 轨道相位。 */
  angle: number;
  /** 公转角速度（弧度/秒）。 */
  speed: number;
  size: number;
  hue: string;
  kind: "asset" | "intent";
  /** 该行星对应的价值分（仅 intent 有意义，0..100）。 */
  value: number;
};

type GalaxyMorph = "spiral" | "barred" | "elliptical" | "irregular";

type Galaxy = {
  id: string;
  hue: string;
  label: string;
  status: string;
  findings: number;
  /** 空间位置。 */
  px: number;
  py: number;
  pz: number;
  /** 倾角旋转矩阵（标量展开，避免每帧建对象）。 */
  m11: number;
  m12: number;
  m13: number;
  m21: number;
  m22: number;
  m23: number;
  m31: number;
  m32: number;
  m33: number;
  tilt: number;
  /** 星系形态（旋涡/棒旋/椭圆/不规则）。 */
  morph: GalaxyMorph;
  stars: Star[];
  clouds: Cloud[];
  radius: number;
  planets: Planet[];
  /** 运行中意图数（>0 才播攻击特效）。 */
  running: number;
  /** 旋臂图案的角速度（弧度/秒，正负表示旋转方向）。 */
  spin: number;
  /** 标签在星系上方还是下方（同排交错，避免互相压叠）。 */
  labelAbove: boolean;
  /** 选中态的淡入淡出（0 = 完全变暗，1 = 正常）。 */
  fade: number;
  halo: HTMLCanvasElement;
  core: HTMLCanvasElement;
  /**
   * 预渲染的「正面星图」：把该星系所有星点/星云/核球一次性画进一张离屏画布。
   * 渲染时每帧只做一次 drawImage（旋转+压扁），而不是几千次 fillRect——
   * 这样星点能带柔光、彼此叠加成连续的雾带，而不是硬边方块点阵。
   */
  sprite: HTMLCanvasElement;
};

type LabelSlot = {
  el: HTMLDivElement;
  x: number;
  y: number;
  above: boolean;
  opacity: number;
};

type SkyStar = {
  x: number;
  y: number;
  z: number;
  size: number;
  cr: number;
  cg: number;
  cb: number;
  ph: number;
};

/* ------------------------------------------------------------------ */
/* 贴图                                                                */
/* ------------------------------------------------------------------ */

/** 柔光贴图（星系晕 / 核球）。 */
function glowSprite(color: string, intensity: number): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  const [r, g, b] = hexRgb(color);
  const R = Math.round(255 * r);
  const G = Math.round(255 * g);
  const B = Math.round(255 * b);
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, `rgba(255,255,255,${0.95 * intensity})`);
  grad.addColorStop(0.08, `rgba(${R},${G},${B},${0.6 * intensity})`);
  grad.addColorStop(0.28, `rgba(${R},${G},${B},${0.18 * intensity})`);
  grad.addColorStop(0.6, `rgba(${R},${G},${B},${0.05 * intensity})`);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return c;
}

/** 星云贴图：几十个低透明度小圆叠成不规则气团。 */
function nebulaSprite(seed: number, color: string): HTMLCanvasElement {
  const size = 192;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  const rnd = mulberry32(seed);
  const [r, g, b] = hexRgb(color);
  const R = Math.round(255 * r);
  const G = Math.round(255 * g);
  const B = Math.round(255 * b);
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 64; i++) {
    const a = rnd() * Math.PI * 2;
    const rr = rnd() ** 0.7 * size * 0.3;
    const x = size / 2 + Math.cos(a) * rr;
    const y = size / 2 + Math.sin(a) * rr * 0.72;
    const rad = 8 + rnd() * 26;
    const alpha = 0.05 + rnd() * 0.1;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, `rgba(${R},${G},${B},${alpha.toFixed(3)})`);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

/* ------------------------------------------------------------------ */
/* 星系构建                                                            */
/* ------------------------------------------------------------------ */

/** 绕 X 轴倾斜 + 绕 Y 轴自转的合成矩阵 R = Ry(yaw)·Rx(tilt)，按行展开。 */
function tiltMatrix(tilt: number, yaw: number, roll: number): number[] {
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const [a, b, c, d, e, f, g, h, i] = [cy, sy * st, sy * ct, 0, ct, -st, -sy, cy * st, cy * ct];
  // 左乘绕 Z 轴（视线附近）的旋转：改变椭圆长轴的屏幕朝向，
  // 否则所有星系的椭圆都躺成同一个方向，一眼能看出是同一套模板。
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  return [
    cr * a - sr * d,
    cr * b - sr * e,
    cr * c - sr * f,
    sr * a + cr * d,
    sr * b + cr * e,
    sr * c + cr * f,
    g,
    h,
    i,
  ];
}

/**
 * 星系在空间里的站位：两排 + 前后错落。
 * 取 2 排 × 5 列，行内左右铺开，行间留出竖直间隔，后排（z 更负）在画面上更靠上，
 * 形成「深空里一片星系」的层次，而不是平面上一个圆环。
 */
/**
 * 星系站位：两排错落 + 每排独立居中。
 *
 * 为什么不是环形：大屏画幅是 1600×605 的超宽比例，环形排布在四个角上会
 * 被画幅裁掉，中间反而空出一大块。两排横向铺开能把宽度用满，靠相机俯角
 * 让后排（z 更小）在画面上抬高，形成纵深层次。
 */
/**
 * 星系站位：带尺寸约束的随机散布（尺寸感知的泊松盘采样）。
 *
 * 之前用「行装箱」排布，结果天然把人排成两排，一股传送带感——这正是画面
 * 显得"工整"的根本原因，调参数救不回来。现在换成真正的随机散布：
 *
 *   1. 按尺寸从大到小依次落位（大星系先占位，避免被小星系挤到角落）；
 *   2. 每个星系在画幅内随机撒点，要求与已落位的星系不重叠（含间距系数）；
 *   3. 撒 200 次都不行的话，退而求其次选「最不挤」的那个点；
 *   4. 轻微向中心加权，让分布有疏密、不是均匀噪声。
 *
 * 这是真实的星系群分布方式：位置无规律、间距由各自体量决定。
 */
function solveLayout(
  items: GalaxyItem[],
  radii: number[],
  view: { w: number; h: number },
): Array<{ x: number; y: number }> {
  const focal = view.h / 2 / Math.tan(FOV / 2);
  const pxPerUnit = focal / HOME_DIST;
  const pr = radii.map((r) => r * pxPerUnit);

  // 横向留出「旋转余量」：yaw 最大 ±0.62rad，cos≈0.81，
  // 所以布局宽度按 0.8 预收窄，转到极端角度时也不会被画幅切掉。
  const halfW = Math.max(40, (view.w / 2 - 26) * 0.8);
  const halfH = Math.max(30, view.h / 2 - 30);
  const rnd = mulberry32(9137 + items.length * 131);
  const placed: Array<{ x: number; y: number; r: number }> = [];
  const out: Array<{ x: number; y: number }> = new Array(items.length);

  // 大星系优先落位。
  const order = items.map((_, i) => i).sort((a, b) => pr[b] - pr[a]);

  for (const i of order) {
    const r = pr[i];
    const limX = Math.max(0, halfW - r);
    const limY = Math.max(0, halfH - r * 0.68);
    let best: { x: number; y: number } | null = null;
    let bestClear = -Infinity;

    for (let attempt = 0; attempt < 240; attempt++) {
      // 向中心加权：sqrt(rand) 让点更偏向外围，避免全堆在中心。
      const spread = Math.sqrt(rnd());
      const ang = rnd() * Math.PI * 2;
      // 前 60 次偏向中心，之后放开到全画幅，形成疏密层次。
      const bias = attempt < 60 ? 0.72 : 1;
      const x = Math.cos(ang) * spread * limX * bias;
      const y = Math.sin(ang) * spread * limY * bias;

      let clear = Infinity;
      for (const q of placed) {
        // 盘面是扁的：纵向间距按 0.7 折算
        const dx = x - q.x;
        const dy = (y - q.y) / 0.7;
        const d = Math.hypot(dx, dy) - (r + q.r) * 1.14;
        if (d < clear) clear = d;
      }
      if (clear === Infinity) clear = 9999;

      if (clear >= 0) {
        best = { x, y };
        break;
      }
      if (clear > bestClear) {
        bestClear = clear;
        best = { x, y };
      }
    }

    const spot = best ?? { x: 0, y: 0 };
    placed.push({ x: spot.x, y: spot.y, r });
    out[i] = spot;
  }

  // 整组略下移：上方留出顶部指标卡的空间，视觉重心才在画布中央。
  return out.map((p) => ({ x: p.x, y: p.y - 14 }));
}

/**
 * 行星编排：项目里的资产 → 盘面外圈行星；运行中的意图 → 内圈"战位"行星。
 *
 * 用项目的确定性随机（seed 取自 id）保证同一个资产每次都在同一条轨道上，
 * 数据轮询刷新时行星不会跳来跳去。
 */
function buildPlanets(item: GalaxyItem, index: number): Planet[] {
  const rnd = mulberry32(seedOf(`${item.id}:${item.hue}`));
  // 先把 buildGalaxy 用掉的随机数走一遍，保证行星与星点不共享同一段相位。
  for (let i = 0; i < 260; i++) rnd();

  const planets: Planet[] = [];
  const assetList = item.assets.slice(0, 12);
  const n = Math.max(1, assetList.length);
  assetList.forEach((_, i) => {
    planets.push({
      r: 4.4 + (i / n) * 5.6 + rnd() * 0.8,
      angle: (i / n) * Math.PI * 2 + rnd() * 0.5,
      speed: (0.12 + rnd() * 0.1) / (1 + i * 0.12),
      size: 0.55 + rnd() * 0.85,
      hue: PALETTE[(index + i * 3) % PALETTE.length],
      kind: "asset",
      value: 0,
    });
  });
  // 运行中意图 → 内圈「战位」行星。
  //
  // 价值分决定两件事：
  //   - 轨道半径：分越高越靠内（越核心的方向越靠近核球，符合"主线"的直觉）
  //   - 尺寸：分越高越大，一眼能看出哪条方向是重点
  // 没有分会（评分尚未跑）时按 60 处理，保持中性。
  const scores = item.intentScores.slice(0, Math.min(item.running, 5));
  const count = Math.max(scores.length, Math.min(item.running, 5));
  for (let i = 0; i < count; i++) {
    const value = scores[i] ?? 60;
    const t = clamp(value, 0, 100) / 100;
    planets.push({
      // 3.0（最高分，最内）→ 5.4（最低分，最外）
      r: 5.4 - t * 2.4,
      angle: rnd() * Math.PI * 2,
      speed: 0.7 + rnd() * 0.5,
      size: 0.6 + t * 0.9,
      hue: "#fca5a5",
      kind: "intent",
      value: clamp(value, 0, 100),
    });
  }
  return planets;
}

/**
 * 形态分配：按项目规模排名轮转，而不是纯随机。
 *
 * 纯随机的问题：规模最大的三四颗可能恰好都抽到 spiral，画面上最显眼的
 * 几颗就长得一模一样，"一个模子"的感觉主要来自这里。改成按排名轮转后，
 * 大星系一定分属不同形态；小星系再用随机填充剩下的位置。
 */
const MORPH_CYCLE: GalaxyMorph[] = ["spiral", "barred", "elliptical", "irregular", "spiral", "barred"];
function pickMorph(item: GalaxyItem, rank: number, total: number): GalaxyMorph {
  // 按规模降序的排名：前几名强制轮转，保证形态不重复。
  if (rank < MORPH_CYCLE.length && total > 3) return MORPH_CYCLE[rank];
  const rnd = mulberry32(seedOf(`morph:${item.id}`));
  return MORPH_CYCLE[Math.floor(rnd() * MORPH_CYCLE.length)];
}

/**
 * 预着色的柔光星点缓存：按颜色量化分桶。
 * 逐帧画几千个渐变太慢，预生成 8×8×8 = 512 个小贴图，之后只 drawImage。
 */
const COLOR_DOT_CACHE = new Map<string, HTMLCanvasElement>();
function colorDot(r: number, g: number, b: number): HTMLCanvasElement {
  const key = `${Math.round(r * 7)}-${Math.round(g * 7)}-${Math.round(b * 7)}`;
  const hit = COLOR_DOT_CACHE.get(key);
  if (hit) return hit;
  const size = 32;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const [R, G, B] = key.split("-").map((v) => Math.round((Number(v) / 7) * 255));
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, `rgba(${R},${G},${B},1)`);
    grad.addColorStop(0.24, `rgba(${R},${G},${B},0.6)`);
    grad.addColorStop(0.58, `rgba(${R},${G},${B},0.16)`);
    grad.addColorStop(1, `rgba(${R},${G},${B},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  COLOR_DOT_CACHE.set(key, c);
  return c;
}

const CLOUD_TEX: HTMLCanvasElement[] = [];
function cloudTexture(i: number, hue: string): HTMLCanvasElement {
  const idx = i % 4;
  if (CLOUD_TEX[idx]) return CLOUD_TEX[idx];
  const size = 192;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const [r, g, b] = hexRgb(hue);
    const R = Math.round(r * 255);
    const G = Math.round(g * 255);
    const B = Math.round(b * 255);
    const rnd = mulberry32(7331 + idx * 977);
    ctx.globalCompositeOperation = "lighter";
    for (let k = 0; k < 56; k++) {
      const a = rnd() * Math.PI * 2;
      const rr = rnd() ** 0.7 * size * 0.28;
      const x = size / 2 + Math.cos(a) * rr;
      const y = size / 2 + Math.sin(a) * rr * 0.75;
      const rad = 10 + rnd() * 30;
      const alpha = 0.04 + rnd() * 0.09;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, rad);
      grad.addColorStop(0, `rgba(${R},${G},${B},${alpha.toFixed(3)})`);
      grad.addColorStop(1, `rgba(${R},${G},${B},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  CLOUD_TEX[idx] = c;
  return c;
}

/**
 * 把整个星系画成一张「正面星图」。
 *
 * 为什么必须预渲染：逐帧画几千个星点只能用 fillRect（硬边方块），旋臂会变成
 * 点阵虚线——这正是之前"很丑"的根源。离屏画布上可以放心用柔光贴图叠加，
 * 星点自然融成连续的星云带；每帧再整张旋转，视觉上等价于星点自转。
 */
function renderSprite(g: Galaxy): HTMLCanvasElement {
  const SIZE = 760;
  const c = document.createElement("canvas");
  c.width = c.height = SIZE;
  const ctx = c.getContext("2d");
  if (!ctx) return c;

  const cx = SIZE / 2;
  // 星图要覆盖 2.4 倍半径（星云会外溢到盘面之外）
  const k = SIZE / (g.radius * 2.4);
  ctx.globalCompositeOperation = "lighter";

  // 星云底雾
  for (const cl of g.clouds) {
    const tex = cloudTexture(cl.tex, g.hue);
    const sz = cl.scale * k;
    if (sz < 2) continue;
    ctx.save();
    ctx.globalAlpha = cl.alpha * 2.2;
    ctx.translate(cx + cl.x * k, cx + cl.z * k);
    ctx.rotate(cl.rotation);
    ctx.drawImage(tex, -sz / 2, -sz / 2, sz, sz * 0.8);
    ctx.restore();
  }

  // 星点：先在独立层上画，再整体做一次高斯模糊后叠加。
  //
  // 为什么要多这一步：单点无论怎么加，只要直径是有限像素，放大看永远是
  // 「一颗颗」；真实星系的观感来自大量点光源在光学系统里弥散、彼此连成
  // 连续亮带。这里用「画散点 + 整体模糊」模拟这个过程，一遍即可。
  const layer = document.createElement("canvas");
  layer.width = layer.height = SIZE;
  const lctx = layer.getContext("2d");
  if (lctx) {
    lctx.globalCompositeOperation = "lighter";
    for (const s of g.stars) {
      const px = cx + Math.cos(s.angle) * s.r * k;
      const py = cx + Math.sin(s.angle) * s.r * k + s.y * k;
      // 星点直径压小（0.9~2.6px@760），模糊后自然铺开成雾。
      const d = Math.max(1.1, s.size * 1.5);
      lctx.globalAlpha = 0.2 + Math.min(0.4, s.size * 0.16);
      lctx.drawImage(colorDot(s.cr, s.cg, s.cb), px - d, py - d, d * 2, d * 2);
    }
    lctx.globalAlpha = 1;

    // 两遍不同尺度的模糊：小模糊保留星点细节，大模糊拉出雾状外延。
    ctx.save();
    ctx.filter = "blur(1.6px)";
    ctx.globalAlpha = 0.85;
    ctx.drawImage(layer, 0, 0);
    ctx.filter = "blur(7px)";
    ctx.globalAlpha = 0.5;
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
  }
  ctx.globalAlpha = 1;

  // 核球：中心暖白强光
  const coreR = Math.max(6, g.radius * 0.5 * k);
  const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, coreR);
  grad.addColorStop(0, "rgba(255,252,240,0.98)");
  grad.addColorStop(0.18, "rgba(255,238,205,0.62)");
  grad.addColorStop(0.5, "rgba(255,214,160,0.18)");
  grad.addColorStop(1, "rgba(255,190,120,0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cx, coreR, 0, Math.PI * 2);
  ctx.fill();

  return c;
}

function buildGalaxy(
  item: GalaxyItem,
  index: number,
  textures: HTMLCanvasElement[],
  rank: number,
  total: number,
): Galaxy {
  const rnd = mulberry32(seedOf(`${item.id}:${item.hue}`));
  const morph = pickMorph(item, rank, total);

  // 盘径 = 基准 × 规模系数：项目越大盘面越大。
  // 标准差不要拉太开：下限 0.95 倍保证小项目仍能看清形态，上限约 2.4 倍。
  const radius = (7.0 + rnd() * 1.6) * (0.95 + item.scale * 1.45);
  const looseness = 0.7 + rnd() * 1.0;
  const diskThick = 0.5 + rnd() * 1.0;
  const sizeFactor = 0.45 + item.scale * 1.3;
  const [ar, ag, ab] = hexRgb(item.hue);
  const stars: Star[] = [];

  const pushStar = (r: number, angle: number, y: number, c: [number, number, number], size: number) => {
    stars.push({
      r,
      angle,
      y,
      cr: clamp(c[0], 0, 1),
      cg: clamp(c[1], 0, 1),
      cb: clamp(c[2], 0, 1),
      size,
      twinkle: rnd() * Math.PI * 2,
    });
  };

  // 颜色：中心暖白 → 外围项目主色
  const hueAt = (t: number, bright: number): [number, number, number] => {
    const roll = rnd();
    let cr = 1 + (ar - 1) * t;
    let cg = 0.95 + (ag - 0.95) * t;
    let cb = 0.84 + (ab - 0.84) * t;
    if (roll < 0.05) {
      cr = 1.0;
      cg = 0.6;
      cb = 0.76;
    } else if (roll < 0.1) {
      cr = 0.62;
      cg = 0.88;
      cb = 1.0;
    }
    return [cr * bright, cg * bright, cb * bright];
  };

  if (morph === "spiral" || morph === "barred") {
    // 旋涡 / 棒旋：旋臂是「有宽度的带」，抖动随半径放大（真实星系就是这样）。
    let branches = 2;
    if (morph !== "barred" && rnd() < 0.3) branches = 3;
    const turns = 0.8 + rnd() * 0.85;
    const diskCount = Math.round((7000 + rnd() * 4500) * sizeFactor);
    const barLen = morph === "barred" ? radius * (0.22 + rnd() * 0.12) : 0;

    for (let i = 0; i < diskCount; i++) {
      // 棒旋的外臂从棒的末端起旋，所以 r 从 barLen 起步。
      const r = barLen + rnd() ** 0.55 * (radius - barLen);
      const t = r / radius;
      const onArm = rnd() > 0.22;
      const branchAngle = onArm ? ((i % branches) / branches) * Math.PI * 2 : rnd() * Math.PI * 2;
      const spinAngle = onArm ? ((t - barLen / radius) / (1 - barLen / radius)) * Math.PI * 2 * turns : 0;
      const jitter = onArm ? (rnd() - 0.5) * (0.18 + 0.4 * t) * looseness : (rnd() - 0.5) * (1.6 + looseness);

      pushStar(
        r,
        branchAngle + spinAngle + jitter,
        (rnd() - 0.5) * (0.34 * (1 - t * 0.5) + 0.08) * diskThick,
        hueAt(t, 0.72 + rnd() * 0.4),
        0.75 + rnd() ** 2.2 * 2.4,
      );
    }

    // 棒旋的亮棒：沿一条直线密集排布
    if (morph === "barred" && barLen > 0) {
      const barCount = Math.round(1600 * sizeFactor);
      const barAngle = rnd() * Math.PI * 2;
      for (let i = 0; i < barCount; i++) {
        const along = (rnd() - 0.5) * 2 * barLen;
        const across = (rnd() - 0.5) * barLen * 0.5;
        const rr = Math.hypot(along, across);
        pushStar(
          rr,
          barAngle + Math.atan2(across, along),
          (rnd() - 0.5) * 0.3,
          hueAt(0.15, 0.85 + rnd() * 0.3),
          0.8 + rnd() * 1.8,
        );
      }
    }
  } else if (morph === "elliptical") {
    // 椭圆星系：没有旋臂，球/椭球内按高斯分布撒星，中心极亮。
    const count = Math.round((5000 + rnd() * 3200) * sizeFactor);
    const flat = 0.55 + rnd() * 0.3; // 扁率
    for (let i = 0; i < count; i++) {
      // 三次方根保证体积均匀，但视觉上中心更亮（投影叠加）
      const rr = rnd() ** 1.8 * radius;
      const theta = rnd() * Math.PI * 2;
      const u = rnd() * 2 - 1;
      const ring = Math.sqrt(1 - u * u);
      pushStar(
        Math.hypot(Math.cos(theta) * ring * rr, u * rr * flat),
        Math.atan2(u * rr * flat, Math.cos(theta) * ring * rr),
        (rnd() - 0.5) * rr * 0.2,
        hueAt((rr / radius) * 0.7, 0.8 + rnd() * 0.35),
        0.85 + rnd() ** 2 * 2.2,
      );
    }
  } else {
    // 不规则星系：几团星云状团块 + 散落星点，形状完全不规则。
    const clumps = 3 + Math.floor(rnd() * 3);
    const centers = Array.from({ length: clumps }, () => {
      const a = rnd() * Math.PI * 2;
      const rr = (0.15 + rnd() * 0.75) * radius;
      return { x: Math.cos(a) * rr, y: Math.sin(a) * rr * 0.8, spread: radius * (0.18 + rnd() * 0.3) };
    });
    const count = Math.round((4600 + rnd() * 3000) * sizeFactor);
    for (let i = 0; i < count; i++) {
      const c = centers[i % clumps];
      // 团块内高斯散布
      const gx = (rnd() + rnd() + rnd() - 1.5) * c.spread * 0.9;
      const gy = (rnd() + rnd() + rnd() - 1.5) * c.spread * 0.6;
      const x = c.x + gx;
      const y = c.y + gy;
      const rr = Math.hypot(x, y);
      pushStar(
        rr,
        Math.atan2(y, x),
        (rnd() - 0.5) * radius * 0.16,
        hueAt(0.35 + rnd() * 0.5, 0.7 + rnd() * 0.45),
        0.8 + rnd() ** 1.8 * 2.4,
      );
    }
  }

  // 核球：所有形态都有，规模越大越亮越散。
  const bulgeSize = (1.8 + rnd() * 1.2) * (0.7 + item.scale * 0.4);
  const bulgeCount = Math.round((900 + rnd() * 900) * sizeFactor);
  for (let i = 0; i < bulgeCount; i++) {
    const rr = rnd() ** 2.1 * bulgeSize;
    const theta = rnd() * Math.PI * 2;
    const u = rnd() * 2 - 1;
    const ring = Math.sqrt(1 - u * u);
    const warm = 0.82 + rnd() * 0.18;
    pushStar(
      Math.hypot(Math.cos(theta) * ring * rr, u * rr * 0.5),
      Math.atan2(u * rr * 0.5, Math.cos(theta) * ring * rr),
      u * rr * 0.2,
      [1.0 * warm, 0.9 * warm, 0.74 * warm],
      0.85 + rnd() * 1.6,
    );
  }

  // 星云片：椭圆星系不需要（本来就是一团光），其余形态铺出"雾"。
  const clouds: Cloud[] = [];
  if (morph !== "elliptical") {
    const cloudCount = morph === "irregular" ? 10 : 13;
    for (let k = 0; k < cloudCount; k++) {
      const inner = k < cloudCount * 0.4;
      const a = (k / cloudCount) * Math.PI * 2 * 2.1 + rnd() * 0.9;
      const rr = inner ? 1.0 + rnd() * 2.2 : radius * (0.3 + rnd() * 0.62);
      clouds.push({
        x: Math.cos(a) * rr,
        z: Math.sin(a) * rr,
        y: (rnd() - 0.5) * 0.8,
        scale: (inner ? 4.0 : 6.0) + rnd() * 6.0,
        rotation: rnd() * Math.PI,
        alpha: (inner ? 0.18 : 0.12) + rnd() * 0.1,
        tex: (index + k) % Math.max(1, textures.length),
      });
    }
  }

  // 倾角：椭圆星系近乎正圆（各向同性），盘状星系给不同的倾斜/滚转。
  let tilt = 0;
  let roll = 0;
  if (morph === "spiral" || morph === "barred") {
    tilt = (rnd() - 0.5) * 0.3;
    roll = (rnd() - 0.5) * 1.1;
  } else if (morph === "irregular") {
    tilt = (rnd() - 0.5) * 0.5;
    roll = (rnd() - 0.5) * 1.4;
  }
  const yaw = rnd() * Math.PI * 2;
  const [m11, m12, m13, m21, m22, m23, m31, m32, m33] = tiltMatrix(tilt, yaw, roll);

  const galaxy: Galaxy = {
    id: item.id,
    hue: item.hue,
    label: item.label,
    status: item.status,
    findings: item.findings,
    morph,
    // 位置由 solveLayout 统一求解后写入（见 rebuild）。
    px: 0,
    py: 0,
    pz: 0,
    m11,
    m12,
    m13,
    m21,
    m22,
    m23,
    m31,
    m32,
    m33,
    tilt,
    stars,
    clouds,
    radius,
    planets: buildPlanets(item, index),
    running: item.running,
    spin: (0.045 + rnd() * 0.06) * (rnd() > 0.5 ? 1 : -1),
    labelAbove: true,
    fade: 1,
    halo: glowSprite(item.hue, 1),
    core: glowSprite("#fff3dd", 1),
    sprite: null as unknown as HTMLCanvasElement,
  };
  galaxy.sprite = renderSprite(galaxy);
  return galaxy;
}

/* ------------------------------------------------------------------ */
/* 相机与投影                                                          */
/* ------------------------------------------------------------------ */

type Camera = {
  center: { x: number; y: number; z: number };
  targetCenter: { x: number; y: number; z: number };
  dist: number;
  targetDist: number;
  yaw: number;
  pitch: number;
  targetPitch: number;
};

type Basis = {
  camX: number;
  camY: number;
  camZ: number;
  rtX: number;
  rtY: number;
  rtZ: number;
  upX: number;
  upY: number;
  upZ: number;
  fwX: number;
  fwY: number;
  fwZ: number;
};

const HOME_DIST = 108;
const HOME_PITCH = 0.52;
const FOV = (33 * Math.PI) / 180;

function cameraBasis(cam: Camera): Basis {
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const camX = cam.center.x + cam.dist * cp * sy;
  const camY = cam.center.y + cam.dist * sp;
  const camZ = cam.center.z + cam.dist * cp * cy;

  let fwX = cam.center.x - camX;
  let fwY = cam.center.y - camY;
  let fwZ = cam.center.z - camZ;
  const fl = Math.hypot(fwX, fwY, fwZ) || 1;
  fwX /= fl;
  fwY /= fl;
  fwZ /= fl;

  // right = normalize(cross(forward, worldUp))
  let rtX = -fwZ;
  const rtY = 0;
  let rtZ = fwX;
  const rl = Math.hypot(rtX, rtY, rtZ) || 1;
  rtX /= rl;
  rtZ /= rl;

  // up = cross(right, forward)
  const upX = rtY * fwZ - rtZ * fwY;
  const upY = rtZ * fwX - rtX * fwZ;
  const upZ = rtX * fwY - rtY * fwX;

  return { camX, camY, camZ, rtX, rtY, rtZ, upX, upY, upZ, fwX, fwY, fwZ };
}

type Projected = { x: number; y: number; z: number; scale: number };

function project(x: number, y: number, z: number, b: Basis, w: number, h: number): Projected | null {
  const dx = x - b.camX;
  const dy = y - b.camY;
  const dz = z - b.camZ;
  const depth = dx * b.fwX + dy * b.fwY + dz * b.fwZ;
  if (depth < 2) return null;
  const cx = dx * b.rtX + dy * b.rtY + dz * b.rtZ;
  const cy = dx * b.upX + dy * b.upY + dz * b.upZ;
  const focal = h / 2 / Math.tan(FOV / 2);
  const sx = w / 2 + (cx / depth) * focal;
  const sy = h / 2 - (cy / depth) * focal;
  if (sx < -260 || sx > w + 260 || sy < -180 || sy > h + 200) return null;
  return { x: sx, y: sy, z: depth, scale: focal / depth };
}

/* ------------------------------------------------------------------ */
/* 组件                                                                */
/* ------------------------------------------------------------------ */

/**
 * 标签避让：按 y 从上到下逐个放置，若与已放置的矩形相交就往下（或往上）推一行。
 * 星系数量只有 10 个左右，O(n²) 完全够用，而且顺序固定，画面不会抖。
 */
function layoutLabels(slots: LabelSlot[], bounds: { w: number; h: number }): void {
  const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
  slots.sort((a, b) => a.y - b.y);
  const margin = 8;
  const step = 18;
  for (const slot of slots) {
    const el = slot.el;
    const w = el.offsetWidth || 140;
    const h = el.offsetHeight || 36;
    const minX = margin + w / 2;
    const maxX = Math.max(minX, bounds.w - margin - w / 2);
    const baseX = clamp(slot.x, minX, maxX);
    let x = baseX;
    let y = slot.y;

    // 先沿竖直方向推开；被画幅上下边界挡住后，再尝试左右平移。
    // 只有 10 个标签，暴力尝试几十个候选点足够快。
    let ok = false;
    for (let vi = 0; vi < 8 && !ok; vi++) {
      for (const dx of [0, -1, 1, -2, 2]) {
        const cx = clamp(baseX + dx * (w / 2 + 6), minX, maxX);
        const cy = clamp(slot.y + (slot.above ? -vi : vi) * step, margin + h, bounds.h - margin);
        const top = slot.above ? cy - h : cy;
        const box = { x: cx - w / 2, y: top, w, h };
        const hit = placed.some(
          (p) => box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y,
        );
        if (!hit) {
          placed.push(box);
          x = cx;
          y = cy;
          ok = true;
          break;
        }
      }
    }
    if (!ok) {
      // 实在放不下：夹到画幅内最接近的位置（重叠好过消失，也不能飘到画布外）。
      x = baseX;
      y = clamp(slot.y, margin + h, Math.max(margin + h, bounds.h - margin));
      placed.push({ x: x - w / 2, y: slot.above ? y - h : y, w, h });
    }

    el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, ${slot.above ? "-100%" : "0"})`;
    el.style.opacity = String(slot.opacity);
  }
}

function paintLabel(el: HTMLDivElement, item: GalaxyItem): void {
  const pill = el.querySelector<HTMLElement>('[data-role="pill"]');
  const dot = el.querySelector<HTMLElement>('[data-role="dot"]');
  const name = el.querySelector<HTMLElement>('[data-role="name"]');
  const meta = el.querySelector<HTMLElement>('[data-role="meta"]');
  const c = STATUS_DOT[item.status] ?? item.hue;
  if (pill) pill.style.border = `1px solid ${item.hue}38`;
  if (dot) {
    dot.style.background = c;
    dot.style.boxShadow = `0 0 8px ${c}`;
  }
  if (name) name.textContent = item.label;
  if (meta) meta.textContent = `${STATUS_LABEL[item.status] ?? item.status} · ${item.findings} 发现`;
}

export function GalaxyField({
  items,
  selectedId,
  onSelect,
}: {
  items: GalaxyItem[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const labelHostRef = React.useRef<HTMLDivElement>(null);
  const [unsupported, setUnsupported] = React.useState(false);

  const galaxiesRef = React.useRef<Galaxy[]>([]);
  const labelElsRef = React.useRef<Map<string, HTMLDivElement>>(new Map());
  const camRef = React.useRef<Camera>({
    center: { x: 0, y: 0, z: 0 },
    targetCenter: { x: 0, y: 0, z: 0 },
    dist: HOME_DIST,
    targetDist: HOME_DIST,
    // 布局是在「相机正对」的假设下算的，yaw 必须从 0 起（拖拽可改）。
    yaw: 0,
    pitch: HOME_PITCH,
    targetPitch: HOME_PITCH,
  });
  const selectedRef = React.useRef(selectedId);
  selectedRef.current = selectedId;
  const selectRef = React.useRef(onSelect);
  selectRef.current = onSelect;
  const itemsRef = React.useRef(items);
  itemsRef.current = items;
  const texturesRef = React.useRef<HTMLCanvasElement[]>([]);
  const skyRef = React.useRef<SkyStar[]>([]);
  const sizeRef = React.useRef({ w: 0, h: 0, dpr: 1 });

  const structureKey = items.map((i) => `${i.id}:${i.hue}`).join("|");
  const labelKey = items.map((i) => `${i.id}:${i.label}:${i.status}:${i.findings}`).join("|");
  // 行星来自 policy-view（8s 轮询），比星点晚到；用它单独驱动行星刷新。
  const planetKey = items.map((i) => `${i.id}:${i.running}:${i.assets.length}`).join("|");

  /** 建立 / 重建星系与标签 DOM。 */
  const rebuild = React.useCallback((list: GalaxyItem[]) => {
    if (texturesRef.current.length === 0) {
      texturesRef.current = PALETTE.slice(0, 5).map((c, i) => nebulaSprite(1337 + i * 97, c));
    }
    // 按规模降序算排名：大星系优先分到不同形态，避免最显眼的几颗长得一样。
    const rankOf = new Map<string, number>();
    for (const [r, item] of [...list].sort((a, b) => b.scale - a.scale).entries()) {
      rankOf.set(item.id, r);
    }
    const built = list.map((item, i) =>
      buildGalaxy(item, i, texturesRef.current, rankOf.get(item.id) ?? i, list.length),
    );
    // 先按「视觉半径」求解不重叠的站位，再写回世界坐标。
    const spots = solveLayout(
      list,
      built.map((g) => g.radius),
      {
        w: sizeRef.current.w || 1600,
        h: sizeRef.current.h || 605,
      },
    );
    // 屏幕像素 → 世界坐标：横向落在 X，纵向落在 Z（而不是 Y）。
    //
    // 这是「旋转后挤成一团」的根因：之前把屏幕纵向映射到世界 Y、z 恒为 0，
    // 所有星系都躺在 XY 平面上；绕 Y 轴旋转时，X 方向的分布会转到景深里，
    // 画面上就只剩一条竖线。映射到 XZ（水平圆盘）后，旋转是绕星系群平移，
    // 分布始终保持二维铺开——这也是真实星系群该有的运动方式。
    //
    // 纵向换算要除以 sin(pitch)：俯角把世界 Z 压缩到屏幕上，
    // 想得到指定像素高度就得反向放大。
    const focal = (sizeRef.current.h || 605) / 2 / Math.tan(FOV / 2);
    const pxPerUnit = focal / HOME_DIST;
    const zPerPx = 1 / (pxPerUnit * Math.max(0.2, Math.sin(HOME_PITCH)));
    built.forEach((g, i) => {
      g.px = spots[i].x / pxPerUnit;
      g.py = 0;
      g.pz = -spots[i].y * zPerPx;
    });
    galaxiesRef.current = built;

    const host = labelHostRef.current;
    if (!host) return;
    const keep = new Set(list.map((i) => i.id));
    for (const [id, el] of labelElsRef.current) {
      if (!keep.has(id)) {
        el.remove();
        labelElsRef.current.delete(id);
      }
    }
    for (const item of list) {
      let el = labelElsRef.current.get(item.id);
      if (!el) {
        el = document.createElement("div");
        el.style.cssText =
          "position:absolute;left:0;top:0;display:flex;flex-direction:column;align-items:center;gap:3px;pointer-events:auto;cursor:pointer;user-select:none;white-space:nowrap;will-change:transform;opacity:0;transition:opacity .25s ease";
        const pill = document.createElement("span");
        pill.dataset.role = "pill";
        pill.style.cssText =
          "display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;background:rgba(8,13,26,.66);backdrop-filter:blur(6px);color:rgba(226,232,240,.95);font-size:11.5px;line-height:1.4;text-shadow:0 1px 6px rgba(0,0,0,.7)";
        const dot = document.createElement("span");
        dot.dataset.role = "dot";
        dot.style.cssText = "width:6px;height:6px;border-radius:50%";
        const name = document.createElement("span");
        name.dataset.role = "name";
        name.style.cssText = "max-width:190px;overflow:hidden;text-overflow:ellipsis";
        pill.append(dot, name);
        const meta = document.createElement("span");
        meta.dataset.role = "meta";
        meta.style.cssText = "font-size:9.5px;color:rgba(148,163,184,.82);letter-spacing:.02em";
        el.append(pill, meta);
        el.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          selectRef.current(selectedRef.current === item.id ? null : item.id);
        });
        host.appendChild(el);
        labelElsRef.current.set(item.id, el);
      }
      paintLabel(el, item);
    }
  }, []);

  // 首次挂载即建立星系：不依赖「数据变化」的时序，避免空场。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在挂载时用当时的 items 建一次，后续由结构签名驱动。
  React.useEffect(() => {
    rebuild(itemsRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 结构（项目集合 / 主色）变化才重建几何。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 以结构签名触发，items 已由签名覆盖。
  React.useEffect(() => {
    const same =
      galaxiesRef.current.length === items.length &&
      items.every((item, i) => galaxiesRef.current[i]?.id === item.id && galaxiesRef.current[i]?.hue === item.hue);
    if (same) return;
    rebuild(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureKey]);

  // 状态 / 发现数变化：只改标签文案。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 以标签签名触发，items 已由签名覆盖。
  React.useEffect(() => {
    for (const item of items) {
      const g = galaxiesRef.current.find((x) => x.id === item.id);
      if (g) {
        g.label = item.label;
        g.status = item.status;
        g.findings = item.findings;
      }
      const el = labelElsRef.current.get(item.id);
      if (el) paintLabel(el, item);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labelKey]);

  // 资产 / 运行中意图变化：只重建行星，不动星点。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 以行星签名触发，items 已由签名覆盖。
  React.useEffect(() => {
    for (const item of items) {
      const g = galaxiesRef.current.find((x) => x.id === item.id);
      if (!g) continue;
      g.running = item.running;
      g.planets = buildPlanets(item, galaxiesRef.current.indexOf(g));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planetKey]);

  // 主渲染循环
  React.useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) {
      setUnsupported(true);
      return;
    }

    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w === 0 || h === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      sizeRef.current = { w, h, dpr };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // 远景星场（确定位置 + 轻微闪烁）
    if (skyRef.current.length === 0) {
      const rnd = mulberry32(90210);
      const sky: SkyStar[] = [];
      for (let i = 0; i < 900; i++) {
        const r = 150 + rnd() ** 0.6 * 260;
        const theta = rnd() * Math.PI * 2;
        const u = rnd() * 2 - 1;
        const ring = Math.sqrt(1 - u * u);
        const tint = rnd();
        sky.push({
          x: Math.cos(theta) * ring * r,
          y: u * r * 0.85,
          z: Math.sin(theta) * ring * r,
          size: 0.4 + rnd() ** 3 * 1.6,
          cr: tint < 0.15 ? 1.0 : 0.86,
          cg: tint < 0.15 ? 0.93 : 0.92,
          cb: tint < 0.15 ? 0.82 : 1.0,
          ph: rnd() * Math.PI * 2,
        });
      }
      skyRef.current = sky;
    }

    // ---- 交互 ----
    let dragging = false;
    let moved = 0;
    let lastX = 0;
    let lastY = 0;
    let downAt = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      moved = 0;
      lastX = e.clientX;
      lastY = e.clientY;
      downAt = performance.now();
      canvas.setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      const cam = camRef.current;
      // 环绕角度限制在 ±35°：星系群是按正面画幅排布的，转到侧面后
      // 边缘星系会被推出画幅、纵向也会被俯角压扁成一排。
      // 限制幅度就等于「环视」——既保留了可交互的立体感，又不会转乱构图。
      cam.yaw = clamp(cam.yaw - dx * 0.004, -0.62, 0.62);
      cam.pitch = clamp(cam.pitch + dy * 0.003, 0.26, 0.86);
      cam.targetPitch = cam.pitch;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      canvas.releasePointerCapture?.(e.pointerId);
      if (moved > 8 || performance.now() - downAt > 700) return;
      // 命中检测：屏幕距离最近的星系，命中半径随投影尺寸缩放。
      const size = sizeRef.current;
      const basis = cameraBasis(camRef.current);
      let best: { id: string; d: number } | null = null;
      for (const g of galaxiesRef.current) {
        const p = project(g.px, g.py, g.pz, basis, size.w, size.h);
        if (!p) continue;
        const hit = Math.max(52, g.radius * p.scale * 1.15);
        const d = Math.hypot(p.x - e.offsetX, p.y - e.offsetY);
        if (d < hit && (!best || d < best.d)) best = { id: g.id, d };
      }
      selectRef.current(best ? best.id : null);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cam = camRef.current;
      cam.targetDist = clamp(cam.targetDist * (1 + Math.sign(e.deltaY) * 0.09), 32, 300);
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    let raf = 0;
    let alive = true;
    let last = performance.now();
    let time = 0;
    let lastFrame = 0;
    let autoYaw = 0;
    // 30fps 上限：投屏场景不需要 60fps，省一半 CPU。
    const FRAME_MS = 1000 / 30;

    const frame = (now: number) => {
      if (!alive) return;
      raf = requestAnimationFrame(frame);
      if (document.hidden) return;
      if (now - lastFrame < FRAME_MS) return;
      const dt = Math.min((now - last) / 1000, 0.12);
      last = now;
      lastFrame = now;
      time += dt;

      const size = sizeRef.current;
      if (size.w === 0 || size.h === 0) return;
      const cam = camRef.current;
      const selected = selectedRef.current;
      const sel = selected ? (galaxiesRef.current.find((g) => g.id === selected) ?? null) : null;

      if (sel) {
        cam.targetCenter = { x: sel.px, y: sel.py, z: sel.pz };
        cam.targetDist = 46;
        cam.targetPitch = 0.58;
      } else {
        // 整组微调：让上下两排在画布内居中，底部标签避开播报板。
        cam.targetCenter = { x: 0, y: 0, z: 0 };
        cam.targetDist = HOME_DIST;
        cam.targetPitch = HOME_PITCH;
      }
      // 整场只做极轻的摇摆（±3°）增加「活」感；连续自转会把按画幅摆好的
      // 两排阵型转成斜线，反而不像深空。星系自身的旋转由星点自转体现。
      if (!dragging && !sel) autoYaw += dt;
      const yaw = cam.yaw + Math.sin(autoYaw * 0.18) * 0.05;

      const lerp = Math.min(1, dt * 3.4);
      cam.center.x += (cam.targetCenter.x - cam.center.x) * lerp;
      cam.center.y += (cam.targetCenter.y - cam.center.y) * lerp;
      cam.center.z += (cam.targetCenter.z - cam.center.z) * lerp;
      cam.dist += (cam.targetDist - cam.dist) * Math.min(1, dt * 3.2);
      cam.pitch += (cam.targetPitch - cam.pitch) * Math.min(1, dt * 3.2);

      const basis = cameraBasis({ ...cam, yaw });
      ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
      ctx.clearRect(0, 0, size.w, size.h);
      ctx.globalCompositeOperation = "lighter";

      // 远景星
      for (const s of skyRef.current) {
        const p = project(s.x, s.y, s.z, basis, size.w, size.h);
        if (!p) continue;
        const a = (0.35 + 0.4 * (0.5 + 0.5 * Math.sin(time * 1.05 + s.ph))) * Math.min(1, 320 / p.z);
        ctx.fillStyle = `rgba(${Math.round(255 * s.cr)},${Math.round(255 * s.cg)},${Math.round(255 * s.cb)},${(a * 0.8).toFixed(3)})`;
        const sz = Math.max(0.7, Math.min(2.4, s.size * (120 / p.z)));
        ctx.fillRect(p.x, p.y, sz, sz);
      }

      // 标签位置（画完星系后统一避让，避免互相压叠）
      const pending: LabelSlot[] = [];

      // 星系
      for (const g of galaxiesRef.current) {
        const isSel = selected === g.id;
        let targetFade = 1;
        if (selected) targetFade = isSel ? 1 : 0.16;
        g.fade += (targetFade - g.fade) * Math.min(1, dt * 6);

        const gp = project(g.px, g.py, g.pz, basis, size.w, size.h);
        if (!gp) {
          const el = labelElsRef.current.get(g.id);
          if (el) el.style.opacity = "0";
          continue;
        }
        const k = gp.scale;

        // 星系晕
        const haloScale = g.radius * 2.8 * k;
        if (haloScale > 4) {
          ctx.globalAlpha = 0.34 * g.fade;
          ctx.drawImage(g.halo, gp.x - haloScale, gp.y - haloScale, haloScale * 2, haloScale * 2);
          ctx.globalAlpha = 1;
        }

        // 星系主体：整张预渲染星图，按自转角旋转、按盘面倾角压扁后一次画出。
        //
        // 自转用「旋转整张图」表达：预渲染时星点已在正面排好，整图旋转等价于
        // 全部星点绕中心转，而且不会因为逐点重算出现相位漂移。
        const spriteR = g.radius * 1.2 * k;
        if (spriteR > 2) {
          ctx.save();
          ctx.globalAlpha = g.fade;
          ctx.translate(gp.x, gp.y);
          // 盘面的透视压扁：相机俯角越大，盘面看起来越扁
          ctx.scale(1, Math.max(0.16, Math.sin(HOME_PITCH) * 0.92));
          ctx.rotate(time * g.spin);
          ctx.drawImage(g.sprite, -spriteR, -spriteR, spriteR * 2, spriteR * 2);
          ctx.restore();
        }

        // 实时攻击特效：任务在跑时，从核球向"战位"行星连续发射能量弹，
        // 命中处炸开波纹。只在选中该星系时出现，避免全景下满屏乱飞。
        if (isSel && g.running > 0 && g.planets.length > 0) {
          const intents = g.planets.filter((pl) => pl.kind === "intent");
          const coreLocal = { x: 0, y: 0, z: 0 };
          const cp = project(g.px, g.py, g.pz, basis, size.w, size.h);
          if (cp) {
            // 3 条随时间循环的弹道，每条错开相位
            for (let shot = 0; shot < 3; shot++) {
              const target = intents[shot % Math.max(1, intents.length)];
              if (!target) break;
              const theta = target.angle + time * target.speed;
              const lx = Math.cos(theta) * target.r;
              const lz = Math.sin(theta) * target.r;
              const wx = g.m11 * lx + g.m13 * lz;
              const wy = g.m21 * lx + g.m23 * lz;
              const wz = g.m31 * lx + g.m33 * lz;
              const tp = project(g.px + wx, g.py + wy, g.pz + wz, basis, size.w, size.h);
              if (!tp) continue;

              // 0→1 的飞行进度；到 1 之后炸开波纹再重置。
              const cycle = (time * 0.8 + shot * 0.34) % 1;
              const head = cycle < 0.7 ? cycle / 0.7 : 1;

              // 弹道：一段带辉光的能量束 + 头部亮点，比单纯的点列更"有攻击感"。
              const tailLen = 0.42;
              const t0 = Math.max(0, head - tailLen);
              const hx = cp.x + (tp.x - cp.x) * head;
              const hy = cp.y + (tp.y - cp.y) * head;
              const tx = cp.x + (tp.x - cp.x) * t0;
              const ty = cp.y + (tp.y - cp.y) * t0;
              const beam = ctx.createLinearGradient(tx, ty, hx, hy);
              beam.addColorStop(0, "rgba(251,113,133,0)");
              beam.addColorStop(0.55, "rgba(251,146,120,0.55)");
              beam.addColorStop(1, "rgba(255,236,210,0.95)");
              ctx.strokeStyle = beam;
              ctx.lineWidth = 2.2;
              ctx.lineCap = "round";
              ctx.beginPath();
              ctx.moveTo(tx, ty);
              ctx.lineTo(hx, hy);
              ctx.stroke();
              // 束外层柔光
              ctx.strokeStyle = "rgba(251,113,133,0.22)";
              ctx.lineWidth = 6;
              ctx.beginPath();
              ctx.moveTo(tx, ty);
              ctx.lineTo(hx, hy);
              ctx.stroke();
              // 头部亮点
              const headGlow = ctx.createRadialGradient(hx, hy, 0, hx, hy, 9);
              headGlow.addColorStop(0, "rgba(255,255,255,0.95)");
              headGlow.addColorStop(0.35, "rgba(255,190,150,0.7)");
              headGlow.addColorStop(1, "rgba(251,113,133,0)");
              ctx.fillStyle = headGlow;
              ctx.beginPath();
              ctx.arc(hx, hy, 9, 0, Math.PI * 2);
              ctx.fill();

              // 命中波纹
              if (cycle >= 0.7) {
                const hit = (cycle - 0.7) / 0.3;
                const rr = 4 + hit * 22;
                ctx.strokeStyle = `rgba(251,113,133,${(1 - hit).toFixed(3)})`;
                ctx.lineWidth = 1.6;
                ctx.beginPath();
                ctx.arc(tp.x, tp.y, rr, 0, Math.PI * 2);
                ctx.stroke();
                // 命中闪光
                const flash = ctx.createRadialGradient(tp.x, tp.y, 0, tp.x, tp.y, rr * 0.8);
                flash.addColorStop(0, `rgba(255,220,200,${(0.55 * (1 - hit)).toFixed(3)})`);
                flash.addColorStop(1, "rgba(0,0,0,0)");
                ctx.fillStyle = flash;
                ctx.beginPath();
                ctx.arc(tp.x, tp.y, rr * 0.8, 0, Math.PI * 2);
                ctx.fill();
              }
            }

            // 核心脉冲：提示"这台机器正在输出"
            const pulse = 0.5 + 0.5 * Math.sin(time * 3.2);
            const coreR = Math.max(8, g.radius * 0.35 * k);
            const coreGlow = ctx.createRadialGradient(cp.x, cp.y, 0, cp.x, cp.y, coreR * (1.2 + pulse * 0.5));
            coreGlow.addColorStop(0, `rgba(251,191,36,${(0.32 + pulse * 0.2).toFixed(3)})`);
            coreGlow.addColorStop(0.5, `rgba(251,113,133,${(0.12 + pulse * 0.08).toFixed(3)})`);
            coreGlow.addColorStop(1, "rgba(0,0,0,0)");
            ctx.fillStyle = coreGlow;
            ctx.beginPath();
            ctx.arc(cp.x, cp.y, coreR * (1.2 + pulse * 0.5), 0, Math.PI * 2);
            ctx.fill();
            void coreLocal;
          }
        }

        // 行星系统：只有被选中的星系才展开，避免全景下变成一堆噪点。
        if (isSel && g.planets.length > 0) {
          const appear = clamp((cam.dist - 30) / 40, 0, 1); // 越近越清晰
          for (const pl of g.planets) {
            const isIntent = pl.kind === "intent";
            // 轨道环
            const ringR = pl.r * k;
            if (ringR > 12) {
              ctx.beginPath();
              const seg = 72;
              let prev: { x: number; y: number } | null = null;
              for (let i = 0; i <= seg; i++) {
                const a = (i / seg) * Math.PI * 2;
                const lx = Math.cos(a) * pl.r;
                const lz = Math.sin(a) * pl.r;
                const wx = g.m11 * lx + g.m13 * lz;
                const wy = g.m21 * lx + g.m23 * lz;
                const wz = g.m31 * lx + g.m33 * lz;
                const p = project(g.px + wx, g.py + wy, g.pz + wz, basis, size.w, size.h);
                // 投影被裁掉的点不连线，否则会从画幅外拉一条长直线回来。
                if (!p) {
                  prev = null;
                  continue;
                }
                if (prev) ctx.lineTo(p.x, p.y);
                else ctx.moveTo(p.x, p.y);
                prev = { x: p.x, y: p.y };
              }
              ctx.strokeStyle = isIntent ? "rgba(251,113,133,0.3)" : "rgba(148,163,184,0.16)";
              ctx.lineWidth = isIntent ? 1 : 0.6;
              ctx.stroke();
            }

            // 行星本体
            const theta = pl.angle + time * pl.speed;
            const lx = Math.cos(theta) * pl.r;
            const lz = Math.sin(theta) * pl.r;
            const wx = g.m11 * lx + g.m13 * lz;
            const wy = g.m21 * lx + g.m23 * lz;
            const wz = g.m31 * lx + g.m33 * lz;
            const p = project(g.px + wx, g.py + wy, g.pz + wz, basis, size.w, size.h);
            if (!p) continue;
            const pr = clamp(pl.size * k * 1.1, 1.2, 5.2) * (0.6 + 0.4 * appear);

            // 行星光晕。
            //
            // 亮度与光晕半径随「探索价值分」变化：分值高的方向更亮、光晕更大，
            // 领导扫一眼就能看出哪条线是重点。资源行星（value=0）保持中性亮度。
            const [cr, cg, cb] = hexRgb(pl.hue);
            const vT = isIntent ? clamp(pl.value, 0, 100) / 100 : 0;
            const glowA = 0.5 + vT * 0.35; // 0.5 → 0.85
            const glowR = pr * (3.2 + vT * 1.4); // 3.2 → 4.6 倍半径
            const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowR);
            glow.addColorStop(
              0,
              `rgba(${Math.round(cr * 255)},${Math.round(cg * 255)},${Math.round(cb * 255)},${glowA.toFixed(3)})`,
            );
            glow.addColorStop(
              0.45,
              `rgba(${Math.round(cr * 255)},${Math.round(cg * 255)},${Math.round(cb * 255)},${(0.14 + vT * 0.18).toFixed(3)})`,
            );
            glow.addColorStop(1, "rgba(0,0,0,0)");
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(p.x, p.y, glowR, 0, Math.PI * 2);
            ctx.fill();

            // 行星圆盘（受光面偏上）
            const disc = ctx.createRadialGradient(p.x - pr * 0.35, p.y - pr * 0.35, pr * 0.1, p.x, p.y, pr);
            disc.addColorStop(0, `rgba(255,255,255,0.95)`);
            disc.addColorStop(
              0.45,
              `rgba(${Math.round(cr * 255)},${Math.round(cg * 255)},${Math.round(cb * 255)},0.92)`,
            );
            disc.addColorStop(
              1,
              `rgba(${Math.round(cr * 0.35 * 255)},${Math.round(cg * 0.35 * 255)},${Math.round(cb * 0.4 * 255)},0.85)`,
            );
            ctx.fillStyle = disc;
            ctx.beginPath();
            ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
            ctx.fill();

            // 正在被打的意图行星：套一圈红色告警
            if (isIntent) {
              const pulse = 0.5 + 0.5 * Math.sin(time * 4 + pl.angle);
              ctx.strokeStyle = `rgba(251,113,133,${(0.3 + pulse * 0.35).toFixed(3)})`;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.arc(p.x, p.y, pr + 2.5 + pulse * 2.5, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
        }

        // 标签位置先记下来，整轮画完后再统一避让（见下方 layoutLabels）
        const el = labelElsRef.current.get(g.id);
        if (el) {
          if (selected && !isSel) {
            // 选中某颗星系时，其余星系的标签会挤到画幅边缘堆成一排，直接隐藏。
            el.style.opacity = "0";
            continue;
          }
          // 盘面在屏幕上被俯角压扁（约 sin(pitch)），纵向半径只有 radius*k*0.48；
          // 这里留 0.6 倍作为「刚好贴在盘面上方」的距离。
          const gap = Math.max(14, g.radius * k * 0.6);
          pending.push({
            el,
            x: gp.x,
            y: g.labelAbove ? gp.y - gap : gp.y + gap,
            above: g.labelAbove,
            opacity: selected && !isSel ? 0.16 : 1,
          });
        }
      }
      layoutLabels(pending, { w: size.w, h: size.h });
    };
    raf = requestAnimationFrame(frame);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      for (const el of labelElsRef.current.values()) el.remove();
      labelElsRef.current.clear();
    };
  }, []);

  return (
    <div ref={hostRef} className="absolute inset-0">
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />
      <div ref={labelHostRef} className="pointer-events-none absolute inset-0" />
      {unsupported ? (
        <div className="flex h-full items-center justify-center text-muted-foreground text-xs">
          当前浏览器不支持 Canvas 2D，无法渲染星系视图。
        </div>
      ) : null}
    </div>
  );
}
