/**
 * engineer-avatar.tsx：主题内的「工程师」头像。
 *
 * 为什么需要：
 *   团队交接流里，主 Agent / 规划 / 审核 / 每个 Worker 都是一条发言。之前用
 *   字母图标和 "#2038" 文字当头像，读起来像日志 id，不像"一个团队在协作"。
 *   Gatyusha 的团队群聊里每位成员都有固定的人像，读者靠脸就能区分谁在说话。
 *
 * 为什么不引入头像库/图片：
 *   - 这个项目要能离线单机部署，图标包和图片资源都会增加产物体积；
 *   - Worker 是运行时动态产生的（intent id 不固定），必须能按 id 即时生成；
 *   - 头像需要跟 abyss 主题的深色底色协调，外部素材很难统一。
 *   所以这里用「确定性程序化人像」：同一个 seed 永远得到同一张脸，不同
 *   Worker 得到不同的发型/眼镜/耳麦/肤色/卫衣配色，且全部是内联 SVG。
 *
 * 视觉取舍：
 *   - 只保留 32px 下仍能辨认的特征：发型轮廓、眼镜、耳麦、胡须、卫衣领口。
 *   - 背景使用角色色相的深色渐变 + 细环，和暗色主题一致；亮色主题下也不会刺眼。
 *   - 角色有固定外观（主控/规划/审核/系统），Worker 按 id 随机但稳定。
 */
"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

export type EngineerRole = "main" | "planner" | "review" | "worker" | "system";

type HairStyle = "short" | "bun" | "cap" | "hood";

type Look = {
  hue: number;
  hair: HairStyle;
  glasses: boolean;
  headset: boolean;
  beard: boolean;
  skin: string;
  skinShade: string;
  hairColor: string;
  hoodie: string;
  hoodieLight: string;
  accent: string;
  /** 角色身份环（Tailwind 类），与团队流里的身份色一致。 */
  ring: string;
};

const SKIN_TONES: { skin: string; shade: string }[] = [
  { skin: "#f3c9a6", shade: "#dda87f" },
  { skin: "#e8b58c", shade: "#cf9468" },
  { skin: "#d19a6d", shade: "#b47c4f" },
  { skin: "#b87c51", shade: "#9a623c" },
  { skin: "#95603c", shade: "#7a4a2c" },
  { skin: "#70462c", shade: "#5a351f" },
];

const HAIR_COLORS = ["#221d26", "#33241d", "#433026", "#1b1a22", "#4f3a2a", "#2b3038", "#5c412c"];
const WORKER_HUES = [158, 172, 190, 205, 274, 292, 24, 42, 96];

/** 角色固定外观：主控戴眼镜、规划挽发、审核戴帽子+耳麦、系统穿连帽衫。 */
const ROLE_LOOK: Record<EngineerRole, Pick<Look, "hue" | "hair" | "glasses" | "headset" | "beard" | "ring">> = {
  main: { hue: 205, hair: "short", glasses: true, headset: false, beard: false, ring: "ring-sky-400/40" },
  planner: { hue: 265, hair: "bun", glasses: false, headset: false, beard: false, ring: "ring-violet-400/40" },
  review: { hue: 38, hair: "cap", glasses: false, headset: true, beard: false, ring: "ring-amber-400/40" },
  worker: { hue: 170, hair: "short", glasses: false, headset: false, beard: false, ring: "ring-emerald-400/40" },
  system: { hue: 220, hair: "hood", glasses: false, headset: false, beard: false, ring: "ring-slate-400/40" },
};

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32：小而稳的伪随机数，保证同一 seed 的外观完全一致。 */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildLook(seed: string, role: EngineerRole, variant: boolean): Look {
  const h = hashSeed(seed);
  const base = ROLE_LOOK[role];
  const rnd = mulberry32(h);
  // Worker 天然按 id 变化；variant 让"同一角色的不同 Agent"（如 14 个 Agent
  // 配置里的自定义 Agent）也能生成不同的脸，而不是共用角色固定外观。
  const vary = role === "worker" || variant;

  // 变化模式从一组互相区分明显的色相里取；固定模式用角色的身份色。
  const hue = vary ? WORKER_HUES[h % WORKER_HUES.length] : base.hue;
  const skin = SKIN_TONES[h % SKIN_TONES.length];
  const hairColor = HAIR_COLORS[(h >>> 5) % HAIR_COLORS.length];
  const hair: HairStyle = vary ? (["short", "bun", "cap", "hood"] as const)[Math.floor(rnd() * 4)] : base.hair;

  return {
    ...base,
    hue,
    hair,
    glasses: vary ? rnd() < 0.42 : base.glasses,
    headset: vary ? rnd() < 0.3 : base.headset,
    beard: vary ? rnd() < 0.28 : base.beard,
    skin: skin.skin,
    skinShade: skin.shade,
    hairColor,
    hoodie: `hsl(${hue} 26% 24%)`,
    hoodieLight: `hsl(${hue} 32% 34%)`,
    accent: `hsl(${hue} 82% 62%)`,
  };
}

export function EngineerAvatar({
  seed,
  role = "worker",
  size = 28,
  title,
  variant = false,
  className,
}: {
  /** 稳定身份：角色用 agent-xxx，Worker 用 worker-<intentId>。 */
  seed: string;
  role?: EngineerRole;
  size?: number;
  /** 无障碍名称，也作为悬停提示。 */
  title?: string;
  /** 同角色下也要生成不同的脸（Agent 清单里的自定义 Agent）。 */
  variant?: boolean;
  className?: string;
}) {
  const look = React.useMemo(() => buildLook(seed, role, variant), [seed, role, variant]);
  // SVG 里的渐变/裁剪 id 必须页面内唯一；useId 含冒号，直接去掉更稳妥。
  const uid = React.useId().replace(/:/g, "");
  const bgId = `eng-bg-${uid}`;
  const clipId = `eng-clip-${uid}`;
  const gradId = `eng-hood-${uid}`;

  const hairBack =
    look.hair === "bun" || look.hair === "hood" ? (
      <ellipse cx="32" cy="27" rx="13.5" ry="14" fill={look.hairColor} />
    ) : null;

  return (
    <span
      className={cn(
        "inline-flex shrink-0 overflow-hidden rounded-full bg-muted ring-2 ring-inset",
        look.ring,
        className,
      )}
      style={{ width: size, height: size }}
      title={title}
    >
      <svg
        viewBox="0 0 64 64"
        width={size}
        height={size}
        role="img"
        aria-label={title ?? "工程师头像"}
        className="block size-full"
      >
        <defs>
          <linearGradient id={bgId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={`hsl(${look.hue} 45% 34%)`} />
            <stop offset="100%" stopColor={`hsl(${look.hue + 18} 42% 17%)`} />
          </linearGradient>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={look.hoodieLight} />
            <stop offset="100%" stopColor={look.hoodie} />
          </linearGradient>
          <clipPath id={clipId}>
            <circle cx="32" cy="32" r="31" />
          </clipPath>
        </defs>

        <g clipPath={`url(#${clipId})`}>
          <circle cx="32" cy="32" r="31" fill={`url(#${bgId})`} />
          {/* 背后的一圈柔光，让头像在深色卡片上不糊成一块 */}
          <circle cx="32" cy="23" r="24" fill="#ffffff" opacity="0.05" />

          {/* 肩膀 / 卫衣 */}
          <path d="M5 64V56c0-8.5 11.5-14.5 27-14.5S59 47.5 59 56v8Z" fill={`url(#${gradId})`} />
          <path
            d="M21 49c2.4 4.8 6 7.2 11 7.2S40.6 53.8 43 49"
            fill="none"
            stroke={look.hoodieLight}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path d="M32 47v9" stroke={look.accent} strokeWidth="1.4" strokeLinecap="round" opacity="0.85" />

          {/* 脖子 */}
          <rect x="27" y="36" width="10" height="12" rx="4.5" fill={look.skinShade} />

          {/* 后层头发（盘发/连帽） */}
          {hairBack}

          {/* 耳朵 + 头 */}
          <circle cx="19.6" cy="29" r="2.7" fill={look.skinShade} />
          <circle cx="44.4" cy="29" r="2.7" fill={look.skinShade} />
          <ellipse cx="32" cy="28.5" rx="12.2" ry="13" fill={look.skin} />

          {/* 五官 */}
          <path
            d="M25 25.4h4.6M34.4 25.4H39"
            stroke={look.hairColor}
            strokeWidth="1.5"
            strokeLinecap="round"
            opacity="0.8"
          />
          <circle cx="27.2" cy="29.2" r="1.5" fill="#1f1b26" />
          <circle cx="36.8" cy="29.2" r="1.5" fill="#1f1b26" />
          <path d="M32 30.2v3" stroke={look.skinShade} strokeWidth="1" strokeLinecap="round" />
          <path
            d="M28.8 35.6c1.6 1.1 4.8 1.1 6.4 0"
            stroke="#8c4a45"
            strokeWidth="1.3"
            fill="none"
            strokeLinecap="round"
          />

          {/* 胡须（Worker 随机） */}
          {look.beard && (
            <path
              d="M22.5 33.5c1.4 6 4.8 9 9.5 9s8.1-3 9.5-9c-2.8 3.2-5.9 4.4-9.5 4.4s-6.7-1.2-9.5-4.4Z"
              fill={look.hairColor}
              opacity="0.92"
            />
          )}

          {/* 前层发型 */}
          {look.hair === "cap" ? (
            <>
              <path d="M18.4 24.5C18.4 16.4 24.2 11 32 11s13.6 5.4 13.6 13.5Z" fill={look.accent} />
              <rect x="15.6" y="22.2" width="32.8" height="3.6" rx="1.8" fill={`hsl(${look.hue} 70% 44%)`} />
            </>
          ) : look.hair === "hood" ? (
            <path
              d="M14.6 33.8c-1.2-13 6.6-21.6 17.4-21.6s18.6 8.6 17.4 21.6c-1.8-8.2-7.6-12.4-17.4-12.4S16.4 25.6 14.6 33.8Z"
              fill={look.hoodieLight}
            />
          ) : (
            <>
              <path
                d="M19.2 25.4C19.2 17.6 24.6 12.6 32 12.6s12.8 5 12.8 12.8c-2.2-4.6-6.4-6.8-12.8-6.8s-10.6 2.2-12.8 6.8Z"
                fill={look.hairColor}
              />
              {look.hair === "bun" && <circle cx="32" cy="10.6" r="4.4" fill={look.hairColor} />}
              <path
                d="M20.4 25.2c0 3.2-.4 6 0 8.4M43.6 25.2c0 3.2.4 6 0 8.4"
                stroke={look.hairColor}
                strokeWidth="2.2"
                strokeLinecap="round"
                opacity="0.75"
              />
            </>
          )}

          {/* 眼镜 */}
          {look.glasses && (
            <g fill="none" stroke="#1b1a22" strokeWidth="1.25" opacity="0.92">
              <circle cx="26.6" cy="29.2" r="4.1" />
              <circle cx="37.4" cy="29.2" r="4.1" />
              <path d="M30.7 29.2h2.6M22.5 28.4l-2.2-.8M41.5 28.4l2.2-.8" strokeLinecap="round" />
            </g>
          )}

          {/* 耳麦 */}
          {look.headset && (
            <g>
              <path
                d="M18.6 28.6C17.6 16.2 24.2 10 32 10s14.4 6.2 13.4 18.6"
                fill="none"
                stroke={look.accent}
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <rect x="15.4" y="26" width="4.6" height="8" rx="2.3" fill={look.accent} />
              <rect x="44" y="26" width="4.6" height="8" rx="2.3" fill={look.accent} />
              <path
                d="M44 33.6c0 2.4-1.6 3.6-4 3.8"
                fill="none"
                stroke={look.accent}
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </g>
          )}

          {/* 内圈高光，压住底部的深色 */}
          <circle cx="32" cy="32" r="30.4" fill="none" stroke="#ffffff" strokeWidth="1" opacity="0.12" />
        </g>
      </svg>
    </span>
  );
}
