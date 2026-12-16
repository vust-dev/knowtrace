import { illustration, Stars, Ground } from "../illustration";
const emblem = (
  <>
    <path d="M1 16 39 4 26 36 16 22Z" fill="#ef7058" />
    <path d="M16 22 39 4 12 20 10 34Z" fill="#b73d47" />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="168" cy="85" r="76" fill="#bfe8eb" />
    <Stars />
    <Ground />
    {[75, 134, 235].map((x, i) => (
      <g key={x} transform={`translate(${x} ${[70, 40, 56][i]})`}>
        <path
          d="M0 26Q-27 48 0 81"
          stroke="#658f97"
          strokeWidth="2"
          fill="none"
        />
        <ellipse rx="23" ry="28" fill={["#f2735e", "#f6b73d", "#4596cf"][i]} />
        <path
          d="M-15 1Q-15-14-5-16"
          stroke="white"
          strokeWidth="4"
          fill="none"
        />
      </g>
    ))}
    <g transform="translate(115 68) rotate(-8) scale(2)">{emblem}</g>
    {["#277bb3", "#eb7650", "#ffb73b"].map((fill, i) => (
      <rect
        x={180 + i * 30}
        key={fill}
        y={127}
        width="28"
        height="28"
        rx="4"
        fill={fill}
      />
    ))}
  </>,
  "#ec655b",
);
