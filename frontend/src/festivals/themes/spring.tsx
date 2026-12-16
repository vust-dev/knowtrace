import "./spring.css";
import type { ArtProps } from "../Festivals";
function Lantern({ x, y, scale }: { x: number; y: number; scale: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path d="M0 20V46" stroke="#af462e" strokeWidth="2" />
      <path d="M-5 49 -3 32H3L5 49Z" fill="#dc4026" />
      <rect x="-12" y="-26" width="24" height="52" rx="4" fill="#96331f" />
      <ellipse rx="31" ry="22" fill="#cd3121" />
      <ellipse rx="22" ry="22" fill="#ef4d2d" stroke="#fc9360" />
      <ellipse rx="10" ry="22" fill="#fa6439" stroke="#ffc583" />
      <path d="M-12-22H12M-12 22H12" stroke="#ffd16d" strokeWidth="4" />
      <circle cy="31" r="4" fill="#e69f32" />
    </g>
  );
}
function Blossom({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {[0, 72, 144, 216, 288].map((a) => (
        <ellipse
          key={a}
          transform={`rotate(${a})`}
          cy="-4"
          rx="3.6"
          ry="5"
          fill="#dc483b"
        />
      ))}
      <circle r="3" fill="#ffd574" />
    </g>
  );
}
export default function Spring({ slot }: ArtProps) {
  if (slot === "mark")
    return (
      <svg viewBox="0 0 44 29">
        <path
          d="M1 24Q18 12 34 16"
          fill="none"
          stroke="#80492d"
          strokeWidth="2"
        />
        <Blossom x={12} y={16} />
        <Blossom x={27} y={10} />
      </svg>
    );
  if (slot === "icon")
    return (
      <svg viewBox="-40 -29 80 80">
        <Lantern x={0} y={0} scale={1} />
      </svg>
    );
  if (slot === "trim")
    return (
      <svg viewBox="0 0 160 40">
        {[24, 65, 106, 147].map((x, i) => (
          <g key={x}>
            <path d={`M${x} 0v12`} stroke="#af462e" />
            <Lantern x={x} y={i % 2 ? 19 : 10} scale={0.42} />
          </g>
        ))}
      </svg>
    );
  return (
    <svg viewBox="0 0 320 180">
      <circle cx="155" cy="89" r="74" fill="#ffdd9f" />
      <circle
        cx="155"
        cy="89"
        r="68"
        stroke="#fff1ca"
        strokeWidth="2"
        fill="none"
      />
      <path d="M4 156Q50 95 115 128T235 123Q266 103 315 157" fill="#eeb17a" />
      <path
        d="M6 153Q56 121 117 151T241 145Q280 129 312 152Q160 191 6 153"
        fill="#cb5433"
      />
      <path
        d="M4 13Q115 56 312 8"
        fill="none"
        stroke="#894931"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M7 10 57 7 99 39M258 23 282 6"
        stroke="#894931"
        strokeWidth="3"
        fill="none"
      />
      <g fill="none" stroke="#fff7df" strokeWidth="5" strokeLinecap="round">
        <path d="M19 112H97Q104 100 83 100Q78 73 55 90Q37 88 36 101H9M209 115H308M218 104H236Q251 82 267 100H291" />
      </g>
      <path
        d="M62 26V40M156 33V45M244 23V40"
        stroke="#af462e"
        strokeWidth="2"
      />
      <Lantern x={62} y={55} scale={0.65} />
      <Lantern x={244} y={56} scale={0.79} />
      <Lantern x={156} y={82} scale={1.53} />
      <path
        d="M156 58 180 82 156 106 132 82Z"
        fill="#b7291b"
        stroke="#ffda86"
        strokeWidth="2"
      />
      <text
        x="156"
        y="91"
        fontSize="25"
        fontWeight="700"
        fill="#ffe296"
        textAnchor="middle"
      >
        福
      </text>
      <Blossom x={27} y={10} />
      <Blossom x={48} y={22} />
      <Blossom x={91} y={32} />
      <Blossom x={266} y={17} />
      <Blossom x={290} y={10} />
    </svg>
  );
}
