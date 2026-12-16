import { illustration, Hills } from "../illustration";
const emblem = (
  <>
    <path
      d="M21 31Q5 30 1 11Q8 3 17 3L20 13 23 3Q33 4 39 11Q35 31 21 31"
      fill="#efae25"
    />
    <path
      d="M20 39V24L9 11M20 24 31 11"
      stroke="#c87828"
      strokeWidth="2"
      fill="none"
    />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="192" cy="62" r="49" fill="#ffe5a1" />
    <Hills near="#da8750" far="#ddb353" />
    <path
      d="M145 150 159 50 172 150M160 96 205 68M159 113 106 67"
      stroke="#8e5337"
      strokeWidth="8"
      fill="#8e5337"
    />
    {[
      [99, 72, 36],
      [199, 65, 41],
      [148, 51, 41],
      [177, 32, 23],
    ].map(([cx, cy, r], i) => (
      <circle
        key={cx}
        cx={cx}
        cy={cy}
        r={r}
        fill={["#eb8031", "#ffb036", "#f69b24", "#ffc63e"][i]}
      />
    ))}
    <g transform="translate(47 28) rotate(22) scale(.8)">{emblem}</g>
    <g transform="translate(236 58) rotate(-20)">{emblem}</g>
    <g transform="translate(91 114) rotate(42)">{emblem}</g>
  </>,
  "#dd962c",
);
