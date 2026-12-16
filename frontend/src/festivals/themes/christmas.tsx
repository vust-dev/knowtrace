import "./christmas.css";
import type { ArtProps } from "../Festivals";

function Tree({ x, y, size }: { x: number; y: number; size: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <path d="M-6 0v-31H6V0" fill="#a6623b" />
      <path d="M0-120 -46-15Q0 0 46-15Z" fill="#126450" />
      <path d="M0-120 -35-46Q0-30 35-46Z" fill="#148564" />
      <path d="M0-120 -24-72Q0-59 24-72Z" fill="#27a17b" />
      <path
        d="M-21-77Q1-66 21-77M-32-50Q0-37 32-50M-41-20Q0-7 41-20"
        fill="none"
        stroke="#fff"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <path
        d="M0-137 4-127 15-126 7-118 9-107 0-113 -9-107 -7-118 -15-126 -4-127Z"
        fill="#f4b83b"
      />
      {[-15, 14, 0, -22, 22].map((x, i) => (
        <circle
          key={i}
          cx={x}
          cy={[-60, -82, -34, -27, -54][i]}
          r="4"
          fill={i % 2 ? "#ffe397" : "#ef5651"}
        />
      ))}
    </g>
  );
}
function Gift({ x, y, color }: { x: number; y: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="36" height="28" rx="4" fill={color} />
      <path
        d="M18 0Q2-18 6-4Q9 0 18 0Q35-18 30-4Q27 0 18 0V28M0 7H36"
        fill="none"
        stroke="#ffe4a5"
        strokeWidth="4"
      />
    </g>
  );
}
export default function Christmas({ slot }: ArtProps) {
  if (slot === "mark")
    return (
      <svg viewBox="0 0 44 29">
        <path fill="#c93d38" d="M3 19Q10-4 25 4Q35 7 39 21L29 13 28 21Z" />
        <path fill="#ed5850" d="M3 19Q8 2 23 4L13 20Z" />
        <g fill="white" stroke="#c5dcd6">
          <rect x="1" y="16" width="31" height="9" rx="4" />
          <circle cx="38" cy="21" r="5" />
        </g>
      </svg>
    );
  if (slot === "icon")
    return (
      <svg viewBox="0 0 120 150">
        <Tree x={60} y={144} size={1} />
      </svg>
    );
  if (slot === "trim")
    return (
      <svg viewBox="0 0 160 40">
        <path
          d="M0 0Q40 37 80 0Q120 37 160 0"
          stroke="#277664"
          strokeWidth="2"
          fill="none"
        />
        {[12, 31, 51, 69, 91, 111, 130, 149].map((x, i) => (
          <g key={x} transform={`translate(${x} ${[10, 18, 17, 9][i % 4]})`}>
            <rect x="-2" width="4" height="7" fill="#215945" />
            <ellipse
              cy="10"
              rx="4"
              ry="6"
              fill={["#e25548", "#efb647", "#57b39a"][i % 3]}
            />
          </g>
        ))}
      </svg>
    );
  return (
    <svg viewBox="0 0 320 180">
      <circle cx="188" cy="83" r="76" fill="#cee9e4" />
      <circle cx="211" cy="47" r="24" fill="#fff5cd" />
      <path
        fill="#95c9bc"
        d="M12 149 74 54 118 120 194 72 246 116 270 84 310 150Z"
      />
      <path fill="white" d="M56 82 74 54 94 84 75 74 68 82 64 78Z" />
      <path
        fill="#e6f6f8"
        d="M5 151Q87 128 179 144T315 145Q266 173 110 169Q29 166 5 151"
      />
      <path d="M66 109H118V148H66Z" fill="#c85242" />
      <path d="M55 113 91 82 128 113Z" fill="#813e32" />
      <path
        d="M55 111 91 80 128 111"
        stroke="white"
        strokeWidth="7"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M75 122H87V134H75ZM99 122H110V148H99Z" fill="#ffe09c" />
      <Tree x={45} y={155} size={0.45} />
      <Tree x={245} y={152} size={0.65} />
      <Tree x={161} y={151} size={1} />
      <Gift x={184} y={130} color="#e05243" />
      <Gift x={109} y={135} color="#d49230" />
      {[
        [28, 65],
        [72, 28],
        [103, 61],
        [225, 95],
        [273, 46],
        [289, 124],
        [124, 30],
        [188, 58],
      ].map(([x, y]) => (
        <path
          key={x}
          transform={`translate(${x} ${y})`}
          d="M0-7V7M-6-3 6 3M-6 3 6-3"
          stroke="#fff"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
