import { achievementArt } from "./achievementArt";
import { Avatar } from "antd";

export const presets = [
  ["fox", "狐狸", "#ed783d", "#ffe6cd"],
  ["panda", "熊猫", "#fffaf1", "#b8e4cf"],
  ["cat", "小猫", "#f7c261", "#fff0c3"],
  ["koala", "考拉", "#91acbd", "#def0ff"],
  ["owl", "猫头鹰", "#a56a4d", "#f9d8c0"],
  ["penguin", "企鹅", "#2d5069", "#bce8f7"],
  ["tiger", "老虎", "#f59e38", "#ffe0bf"],
  ["rabbit", "兔子", "#fff9ee", "#ffcdd7"],
  ["dog", "小狗", "#ffdfab", "#c9ebd4"],
  ["deer", "小鹿", "#cc814a", "#e7dcfa"],
] as const;

type Animal = (typeof presets)[number][0];
const ink = "#253740";
const details = {
  fox: (
    <path
      fill="#fff7ec"
      d="M8 34Q21 34 32 46Q43 34 56 34Q54 56 32 56Q10 56 8 34"
    />
  ),
  panda: (
    <g fill={ink}>
      <ellipse cx="21" cy="36" rx="7" ry="9" />
      <ellipse cx="43" cy="36" rx="7" ry="9" />
    </g>
  ),
  cat: (
    <path
      stroke="#ad6a35"
      strokeWidth="2.5"
      d="m9 40 7 1m-7 5 7-2m39-4-7 1m7 5-7-2"
    />
  ),
  koala: <ellipse cx="32" cy="42" rx="5" ry="7" fill={ink} />,
  owl: (
    <g fill="#ffe6b6">
      <circle cx="21" cy="35" r="11" />
      <circle cx="43" cy="35" r="11" />
    </g>
  ),
  penguin: (
    <path
      fill="#fffcf1"
      d="M12 43C12 22 23 19 32 31C41 19 52 22 52 43Q48 56 32 56Q16 56 12 43"
    />
  ),
  tiger: (
    <path
      fill={ink}
      d="M28 16h8l-4 12zM17 20l7-3 1 10zM47 20l-7-3-1 10zM8 37l9 4-8 1zM56 37l-9 4 8 1z"
    />
  ),
  rabbit: (
    <g fill="#ffa3a4">
      <circle cx="17" cy="43" r="4" />
      <circle cx="47" cy="43" r="4" />
    </g>
  ),
  dog: (
    <>
      <path
        fill="#a35d39"
        d="M19 18C10 13 3 25 3 39Q4 49 11 43Q17 36 19 18M45 18C54 13 61 25 61 39Q60 49 53 43Q47 36 45 18"
      />
      <path fill="#ed8580" d="M28 46h8v4a4 4 0 0 1-8 0Z" />
      <g fill="#fff7e8">
        <ellipse cx="27" cy="43" rx="8" ry="6" />
        <ellipse cx="37" cy="43" rx="8" ry="6" />
      </g>
    </>
  ),
  deer: (
    <g fill="#fff1d6">
      <ellipse cx="32" cy="46" rx="11" ry="9" />
      <circle cx="24" cy="26" r="2.3" />
      <circle cx="32" cy="22" r="2.5" />
      <circle cx="40" cy="26" r="2.3" />
    </g>
  ),
};

/** 两侧耳朵和鹿角镜像绘制，垂耳则覆盖在脸颊前方。 */
function AnimalFace({ kind, fur }: { kind: Animal; fur: string }) {
  const bird = kind === "owl" || kind === "penguin";
  const pointed = kind === "cat" || kind === "fox" || kind === "owl";
  return (
    <svg viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true">
      {kind !== "penguin" &&
        kind !== "dog" &&
        [1, -1].map((side) => (
          <g
            key={side}
            transform={side === 1 ? "" : "translate(64 0) scale(-1 1)"}
            fill={fur}
          >
            {pointed ? (
              <>
                <path d="M9 31 7 8Q19 10 27 21Z" />
                <path fill="#db7062" d="m12 23-1-10 10 7z" />
              </>
            ) : kind === "deer" ? (
              <>
                <path
                  d="M26 20Q19 15 21 5M21 13L15 10"
                  fill="none"
                  stroke="#754332"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
                <path d="M19 24Q15 15 4 17Q5 31 15 31Z" />
                <path fill="#f6ba94" d="M16 24Q12 20 8 21Q10 27 14 28Z" />
              </>
            ) : kind === "rabbit" ? (
              <>
                <ellipse cx="21" cy="18" rx="7" ry="17" />
                <ellipse fill="#ffa3a4" cx="21" cy="16" rx="3" ry="11" />
              </>
            ) : (
              <circle
                cx="14"
                cy="21"
                r={kind === "koala" ? 12 : 9}
                fill={kind === "panda" ? ink : fur}
              />
            )}
          </g>
        ))}
      <rect
        fill={fur}
        x="8"
        y={kind === "rabbit" ? 21 : 16}
        width="48"
        height={kind === "rabbit" ? 35 : 40}
        rx="20"
      />
      {details[kind]}
      {[22, 42].map((x) => (
        <circle
          key={x}
          cx={x}
          cy="35"
          r="3"
          fill={kind === "panda" ? "white" : ink}
        />
      ))}
      {kind !== "koala" && (
        <path
          d={bird ? "M26 41h12l-6 7z" : "M28 41h8q0 4-4 5-4-1-4-5"}
          fill={bird ? "#eb8e23" : ink}
        />
      )}
    </svg>
  );
}

/** 浅端用于左上方高光，深端衬托白色文字。顺序决定已有账号的配色。 */
const initialPalettes = [
  ["#198e81", "#075049"],
  ["#3288ab", "#16436b"],
  ["#577ecd", "#283e83"],
  ["#7973c9", "#423481"],
  ["#9969b5", "#592e74"],
  ["#bd638e", "#75264f"],
  ["#cc656c", "#822d40"],
  ["#ca7245", "#863b25"],
  ["#b88730", "#704211"],
  ["#779649", "#365329"],
  ["#409570", "#14543e"],
  ["#648397", "#2c425a"],
] as const;

/** 同一账号跨页面和尺寸保持同色，缺少账号 ID 的记录按显示名配色。 */
function initialBackground(identity: string) {
  let hash = 0;
  for (let i = 0; i < identity.length; i++) {
    hash = (hash * 31 + identity.charCodeAt(i)) >>> 0;
  }
  const [light, dark] = initialPalettes[hash % initialPalettes.length];
  return [
    "radial-gradient(circle at 16% 5%, #fff2 0 24%, transparent 25%)",
    "radial-gradient(circle at 92% 110%, #fff2 0 39%, transparent 40% 47%, #fff3 48%, transparent 49%)",
    `linear-gradient(145deg, ${light}, ${dark} 85%)`,
  ].join(", ");
}

/** 仅默认头像使用渐变和几何纹理，预设与上传图片沿用原始背景。 */
export function UserAvatar({
  userId,
  name,
  avatar,
  size = 32,
  frame,
}: {
  userId: string | undefined;
  name: string;
  avatar?: string | null;
  size?: number;
  frame?: string | null;
}) {
  const preset = presets.find(([key]) => key === avatar);
  const src = preset ? (
    <AnimalFace kind={preset[0]} fur={preset[2]} />
  ) : avatar ? (
    "/api/v1/avatars/" + encodeURIComponent(avatar)
  ) : undefined;
  const portrait = (
    <Avatar
      aria-hidden="true"
      data-ui="user-avatar"
      size={size}
      src={src}
      style={{
        background: src
          ? (preset?.[3] ?? "#176857")
          : initialBackground(userId ?? name),
        fontSize: size * (src ? 0.46 : 0.5),
        fontWeight: src ? undefined : 600,
        flexShrink: 0,
        lineHeight: preset ? 0 : src ? undefined : 1,
      }}
    >
      {Array.from(name)[0]?.toUpperCase()}
    </Avatar>
  );
  const overlay =
    frame && size >= 32 && achievementArt(frame, "frame", size <= 36);
  if (!overlay) return portrait;
  return (
    <span
      className="framed-avatar"
      data-ui="framed-avatar"
      style={{ width: size, height: size }}
    >
      {portrait}
      <img
        key={overlay}
        data-slot="avatar-frame"
        src={overlay}
        alt=""
        onError={(event) => {
          event.currentTarget.hidden = true;
        }}
      />
    </span>
  );
}
