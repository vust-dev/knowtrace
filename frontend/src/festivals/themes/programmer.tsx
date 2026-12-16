import { illustration, Stars, Ground } from "../illustration";
const emblem = (
  <>
    <rect x="1" y="5" width="38" height="30" rx="6" fill="#163d4d" />
    <path
      d="m9 14 7 6-7 6M19 26H31"
      stroke="#8ff3cd"
      strokeWidth="4"
      fill="none"
    />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="160" cy="88" r="80" fill="#b9e8d7" />
    <Stars />
    <Ground />
    <rect x="59" y="24" width="202" height="124" rx="12" fill="#22485a" />
    <rect x="68" y="34" width="184" height="103" rx="6" fill="#102f42" />
    {["#f27a64", "#ffca61", "#64dcb1"].map((fill, i) => (
      <circle key={fill} cx={82 + i * 13} cy="45" r="4" fill={fill} />
    ))}
    <text
      x="160"
      y="101"
      fontFamily="monospace"
      fontSize="44"
      fontWeight="800"
      textAnchor="middle"
      fill="#91f2bd"
    >
      &lt;1024/&gt;
    </text>
    <path d="M42 142H278L268 156H52Z" fill="#74959d" />
    <path d="M137 145H183" stroke="#eefbf3" strokeWidth="5" />
    <g transform="translate(235 111) scale(1.4)">{emblem}</g>
  </>,
  "#087963",
);
