import { illustration, Stars } from "../illustration";
const emblem = (
  <>
    <path
      d="M20 1 26 14 40 15 29 24 32 38 20 30 8 38 11 24 0 15 14 14Z"
      fill="#ea9b1d"
    />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="160" cy="86" r="77" fill="#ffdaa1" />
    <Stars color="#e98a23" />
    <path
      d="M11 137Q76 71 173 120T312 98L290 146Q168 186 11 137"
      fill="#eb6542"
    />
    <path
      d="M23 152Q128 177 188 126T309 116L288 151Q160 190 23 152"
      fill="#cc3728"
    />
    {[102, 218].map((x) => (
      <g key={x} transform={`translate(${x} 0)`}>
        <path
          d="M-10 142V53H10V142M-20 148H20V138H-20M-23 60H23V49H-23"
          fill="#fff5cb"
        />
        <path
          d="M-10 86 10 70M-10 113 10 97M-10 136 10 121"
          stroke="#f2be6b"
          strokeWidth="5"
        />
        <circle cy="39" r="11" fill="#ffeeb7" />
      </g>
    ))}
    <g transform="translate(138 57) scale(1.1)">{emblem}</g>
  </>,
  "#c83625",
);
