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
};

function AnimalFace({ kind, fur }: { kind: Animal; fur: string }) {
  const bird = kind === "owl" || kind === "penguin";
  const pointed = kind === "cat" || kind === "fox" || kind === "owl";
  return (
    <svg viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true">
      {kind !== "penguin" &&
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

export function UserAvatar({
  name,
  avatar,
  size = 32,
}: {
  name: string;
  avatar?: string | null;
  size?: number;
}) {
  const preset = presets.find(([key]) => key === avatar);
  const src = preset ? (
    <AnimalFace kind={preset[0]} fur={preset[2]} />
  ) : avatar ? (
    "/api/v1/avatars/" + encodeURIComponent(avatar)
  ) : undefined;
  return (
    <Avatar
      aria-hidden="true"
      size={size}
      src={src}
      style={{
        background: preset?.[3] ?? "#176857",
        fontSize: size * 0.46,
        flexShrink: 0,
        lineHeight: preset ? 0 : undefined,
      }}
    >
      {name.slice(0, 1).toUpperCase()}
    </Avatar>
  );
}
