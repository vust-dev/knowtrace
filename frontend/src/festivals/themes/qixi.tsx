import { illustration, Stars } from "../illustration";
const emblem = (
  <>
    <path
      d="m20 1 5 13 14 1-11 9 4 14-12-8-12 8 4-14-11-9 14-1Z"
      fill="#ffbb47"
    />
  </>
);
export default illustration(
  emblem,
  <>
    <rect x="17" y="8" width="286" height="162" rx="81" fill="#343965" />
    <path
      d="M49 146Q116 115 175 50Q214 12 245 25Q171 96 92 164Z"
      fill="#65589c"
    />
    <Stars color="#ffefa8" />
    <path d="M40 143Q160 19 280 143L268 153Q160 55 52 153Z" fill="#b59ce0" />
    <path
      d="M39 138Q160 14 281 138"
      fill="none"
      stroke="#fddaa0"
      strokeWidth="4"
    />
    <g transform="translate(89 35) scale(.9)">{emblem}</g>
    <g transform="translate(192 36) scale(.72)">{emblem}</g>
    {[85, 146, 205].map((x, i) => (
      <path
        key={x}
        transform={`translate(${x} ${i === 1 ? 110 : 127})`}
        fill="#fff"
        d="M0 0Q13-2 18 9Q23-2 36 0L18 17Z"
      />
    ))}
  </>,
  "#8063b0",
);
