import { illustration, Stars, Ground } from "../illustration";
const emblem = (
  <>
    <path
      d="M1 26Q17-7 39 26Q20 39 1 26"
      fill="#fff4d2"
      stroke="#da9959"
      strokeWidth="2"
    />
    <path
      d="M11 15 16 21M19 10 22 18M27 13 29 20"
      stroke="#e5aa6e"
      strokeWidth="2"
    />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="157" cy="79" r="68" fill="#ffca78" />
    <Stars color="#ef9e4b" />
    <Ground color="#a3cdc9" />
    <path d="M58 86Q73 159 159 159Q246 159 262 86" fill="#317d89" />
    <ellipse
      cx="160"
      cy="86"
      rx="102"
      ry="30"
      fill="#ffdba5"
      stroke="#fff9e7"
      strokeWidth="7"
    />
    {[
      [85, 46],
      [143, 36],
      [191, 47],
      [123, 61],
    ].map(([x, y]) => (
      <g key={x} transform={`translate(${x} ${y}) scale(1.5)`}>
        {emblem}
      </g>
    ))}
    <path
      d="M84 124Q161 157 236 124"
      stroke="#fffbe3"
      strokeWidth="4"
      fill="none"
    />
    <path
      d="M194 82 281 16M207 88 291 31"
      stroke="#904322"
      strokeWidth="6"
      strokeLinecap="round"
    />
  </>,
  "#c65b36",
);
