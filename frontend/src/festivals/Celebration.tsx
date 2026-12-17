import { useEffect, useState, type CSSProperties } from "react";
import type { Particle, Rule } from "./rules";

const icons = {
  snow: (
    <path
      d="M10 1v18M2 5l16 10M2 15 18 5M7 3l3 3 3-3M7 17l3-3 3 3M2 9l4-2-1-4M18 11l-4 2 1 4M5 17l1-4-4-2M15 3l-1 4 4 2"
      stroke="currentColor"
      strokeWidth="1.5"
      fill="none"
    />
  ),
  star: (
    <path d="M10 0l2.6 6.8L20 8l-5.6 4.6 1.8 7L10 15.5l-6.2 4 1.8-7L0 8l7.4-1.2Z" />
  ),
  confetti: <rect x="6" y="4" width="8" height="12" rx="2" />,
  lantern: (
    <>
      <rect x="6" y="1" width="8" height="15" rx="1" fill="#d89c25" />
      <rect x="2" y="3" width="16" height="11" rx="5" />
      <path
        d="M8 4q-3 5 0 9m4-9q3 5 0 9M10 16v4"
        fill="none"
        stroke="#ffcd58"
        strokeWidth="1.5"
      />
    </>
  ),
  heart: <path d="M10 18 2 10C-3 3 6-2 10 5c4-7 13-2 8 5Z" />,
  leaf: (
    <>
      <path d="M3 17Q-1 4 18 1q1 17-15 16Z" />
      <path d="M3 17 13 7" stroke="white" strokeWidth="1.3" />
    </>
  ),
  petal: <path d="M5 18Q-2 4 11 1l1 4 5-2Q19 14 5 18Z" />,
  flower: (
    <>
      {[0, 72, 144, 216, 288].map((angle) => (
        <ellipse
          key={angle}
          transform={`rotate(${angle} 10 10)`}
          cx="10"
          cy="5"
          rx="3.4"
          ry="4.6"
        />
      ))}
      <circle cx="10" cy="10" r="2.5" fill="#ffde87" />
    </>
  ),
  bookmark: <path d="M4 1h12v18l-6-5-6 5Z" />,
  page: (
    <>
      <path d="M3 1h10l4 4v14H3Z" />
      <path d="M6 7h8M6 10h8M6 13h5" stroke="white" strokeWidth="1.5" />
    </>
  ),
  cloud: <path d="M5 16a5 5 0 0 1 0-10 6 6 0 0 1 11 2 4 4 0 0 1 0 8Z" />,
  gear: (
    <path
      fillRule="evenodd"
      d="M8 0h4l1 3 3-1 2 2-1 3 3 1v4l-3 1 1 3-2 2-3-1-1 3H8l-1-3-3 1-2-2 1-3-3-1V8l3-1-1-3 2-2 3 1ZM6 10a4 4 0 1 0 8 0 4 4 0 1 0-8 0"
    />
  ),
  balloon: (
    <>
      <ellipse cx="10" cy="7" rx="6" ry="7" />
      <path d="M10 14q-3 3 0 6" stroke="currentColor" fill="none" />
    </>
  ),
  drop: <path d="M10 0Q-3 18 10 19 23 18 10 0Z" />,
};

function particle(shape: Particle, index: number) {
  if (shape === "code") return ["0", "1", "</>"][index % 3];
  return (
    <svg viewBox="0 0 20 20" fill="currentColor">
      {icons[shape]}
    </svg>
  );
}

export function Celebration({
  rule,
  login,
  preview,
}: {
  rule: Rule;
  login: boolean;
  preview: boolean;
}) {
  const [paused, setPaused] = useState(document.hidden);
  useEffect(() => {
    const visibility = () => setPaused(document.hidden);
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  const { shapes, colors, seconds = 8, density = 6 } = rule.animation;
  const count = login ? density * 3 : density;
  // Only the welcome burst is finite. Steady particles reuse their nodes.
  const burst = login || preview ? 0 : 10;
  return (
    <span
      aria-hidden="true"
      className="festival-shower"
      data-paused={paused}
      data-theme={rule.id}
      data-login={login}
      data-preview={preview}
    >
      {Array.from({ length: count + burst }, (_, i) => {
        const shape = shapes[i % shapes.length];
        const once = i >= count;
        const duration = once ? 3.4 : seconds + ((i * 7) % 5) * 0.55;
        const spin =
          shape === "confetti" ||
          shape === "gear" ||
          shape === "leaf" ||
          shape === "snow";
        const style: CSSProperties & Record<"--drift" | "--turn", string> = {
          left: 3 + ((i * 37 + 13) % 94) + "%",
          color: colors[i % colors.length],
          animationDuration: duration + "s",
          animationDelay:
            (once
              ? (i % 10) * 0.12
              : (-duration * ((i * 43 + 17) % 100)) / 100) + "s",
          "--drift": (i % 2 ? -1 : 1) * (8 + (i % 6) * 3) + "px",
          "--turn": (spin ? 240 : 22) * (i % 2 ? -1 : 1) + "deg",
        };
        return (
          <i key={i} data-burst={once} style={style}>
            {particle(shape, i)}
          </i>
        );
      })}
    </span>
  );
}
