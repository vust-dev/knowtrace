import { illustration, Ground } from "../illustration";
const emblem = (
  <>
    <g fill="none" stroke="#237c84" strokeWidth="6">
      <circle cx="20" cy="20" r="12" />
      {[0, 45, 90, 135].map((a) => (
        <path key={a} transform={`rotate(${a} 20 20)`} d="M20 0V8M20 32V40" />
      ))}
    </g>
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="176" cy="85" r="76" fill="#ffe09c" />
    <Ground />
    <g transform="translate(49 26) scale(2.65)">{emblem}</g>
    <g transform="translate(184 90) scale(1.55)">{emblem}</g>
    <path d="M99 125Q99 48 162 48Q224 48 224 125" fill="#f3ae24" />
    <path
      d="M161 52V110"
      stroke="#ffdc70"
      strokeWidth="24"
      strokeLinecap="round"
    />
    <rect x="84" y="118" width="155" height="21" rx="10" fill="#df8124" />
    <rect x="84" y="118" width="155" height="12" rx="6" fill="#ffc744" />
    <path
      d="M228 146Q266 109 270 54"
      stroke="#bd8532"
      fill="none"
      strokeWidth="4"
    />
    {[0, 1, 2, 3].map((i) => (
      <path
        key={i}
        transform={`translate(${266 - 4 * i * i} ${66 + i * 22}) rotate(${i * 12})`}
        fill="#e2a02d"
        d="M0 0Q-21-5-18-25Q2-21 0 0Q20-4 22-23Q0-19 0 0"
      />
    ))}
  </>,
  "#e49124",
);
