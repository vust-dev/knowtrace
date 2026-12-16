import type { ReactNode } from "react";
import type { ArtProps } from "./Festivals";

// A 40×40 emblem for the header and a 320×180 scene for larger surfaces.
export function illustration(
  emblem: ReactNode,
  scene: ReactNode | ((year: number) => ReactNode),
  accent: string,
) {
  return function Illustration({ slot, year }: ArtProps) {
    if (slot === "scene")
      return (
        <svg viewBox="0 0 320 180">
          {typeof scene === "function" ? scene(year) : scene}
        </svg>
      );
    if (slot === "trim")
      return (
        <svg viewBox="0 0 160 40">
          <path
            d="M0 0 Q40 31 80 2T160 0"
            stroke={accent}
            strokeWidth="2"
            fill="none"
          />
          {[12, 53, 94, 135].map((x, i) => (
            <g
              key={x}
              transform={`translate(${x} ${i < 2 ? 8 : 0}) scale(.64)`}
            >
              {emblem}
            </g>
          ))}
        </svg>
      );
    return (
      <svg viewBox={slot === "mark" ? "-4 -3 54 52" : "0 0 40 40"}>
        {emblem}
      </svg>
    );
  };
}
export function Stars({ color = "#ffcf62" }: { color?: string }) {
  return (
    <g fill={color}>
      {[
        [51, 62],
        [91, 27],
        [267, 85],
        [227, 31],
        [286, 46],
        [36, 114],
        [203, 66],
      ].map(([x, y], i) => (
        <path
          key={x}
          transform={`translate(${x} ${y}) scale(${i % 2 ? 1 : 0.65})`}
          d="M0-9Q1-1 8 0Q1 1 0 9Q-1 1-8 0Q-1-1 0-9"
        />
      ))}
    </g>
  );
}
export function Ground({ color = "#97d2bc" }: { color?: string }) {
  return <ellipse cx="160" cy="154" rx="134" ry="13" fill={color} />;
}
export function Hills({ near, far }: { near: string; far: string }) {
  return (
    <>
      <path d="M12 146Q73 51 134 105T254 78L310 148Z" fill={far} />
      <path
        d="M10 145Q60 103 133 137T263 119L310 148Q156 187 10 145Z"
        fill={near}
      />
    </>
  );
}
export function Flower({
  x,
  y,
  r,
  color,
}: {
  x: number;
  y: number;
  r: number;
  color: string;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${r / 20})`}>
      {Array.from({ length: 8 }, (_, i) => (
        <ellipse
          key={i}
          transform={`rotate(${i * 45})`}
          cy="-10"
          rx="5"
          ry="10"
          fill={color}
        />
      ))}
      <circle r="6" fill="#ffcd51" />
    </g>
  );
}
