import "./new-year.css";
import type { ArtProps } from "../Festivals";

function Firework({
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
    <g
      transform={`translate(${x} ${y}) scale(${r / 40})`}
      stroke={color}
      strokeLinecap="round"
    >
      {Array.from({ length: 12 }, (_, i) => (
        <g key={i} transform={`rotate(${i * 30})`}>
          <path d={i % 2 ? "M0-9V-22" : "M0-13V-33"} strokeWidth="4" />
          <circle cy={i % 2 ? -30 : -40} r="2" fill={color} />
        </g>
      ))}
    </g>
  );
}
export default function NewYear({ slot }: ArtProps) {
  if (slot === "mark" || slot === "icon")
    return (
      <svg viewBox="0 0 44 34">
        <path
          fill="#e49b21"
          d="M14 0Q15 13 28 16Q15 18 14 32Q12 18 0 16Q12 14 14 0"
        />
        <path
          fill="#e36148"
          d="M33 0 36 7 43 10 36 13 33 20 30 13 23 10 30 7Z"
        />
      </svg>
    );
  if (slot === "trim")
    return (
      <svg viewBox="0 0 160 40">
        <Firework x={25} y={11} r={18} color="#f2a136" />
        <Firework x={72} y={24} r={12} color="#dc6549" />
        <Firework x={123} y={10} r={26} color="#489e92" />
      </svg>
    );
  return (
    <svg viewBox="0 0 320 180">
      <rect x="24" y="12" width="272" height="155" rx="77" fill="#183e53" />
      <Firework x={98} y={62} r={43} color="#ffbe57" />
      <Firework x={221} y={64} r={36} color="#f88467" />
      <Firework x={160} y={35} r={19} color="#8fdace" />
      <path
        d="M34 111H58V90H78V122H100V103H127V130H196V92H216V110H245V81H264V120H287Q267 167 210 167H108Q58 165 34 111"
        fill="#2f6573"
      />
      <g fill="#ffe4a6">
        {[66, 108, 204, 253].map((x) => (
          <path
            key={x}
            transform={`translate(${x} 111)`}
            d="M0 0H4V6H0ZM0 12H4V18H0Z"
          />
        ))}
      </g>
      <path
        d="M74 133Q127 119 160 145Q194 119 246 133L260 154Q206 146 160 172Q106 146 60 154Z"
        fill="#159581"
        stroke="#0c6158"
        strokeWidth="3"
      />
      <path
        d="M160 163Q128 139 72 146L88 105Q135 102 160 130Q185 102 232 105L248 146Q192 139 160 163"
        fill="#fff7dc"
      />
      <path
        d="M160 163 160 130Q185 102 232 105L248 146Q192 139 160 163"
        fill="#f6cf8c"
      />
      <path
        d="M104 118Q131 118 147 132M99 129Q131 129 145 141M216 118Q191 118 173 132M221 129Q190 129 175 141"
        fill="none"
        stroke="#c18f47"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M160 64Q161 85 181 89Q161 91 160 113Q159 91 139 89Q159 86 160 64"
        fill="#fff4bd"
      />
    </svg>
  );
}
