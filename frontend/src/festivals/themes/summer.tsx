import { illustration, Ground } from "../illustration";
const emblem = (
  <>
    <path d="M1 9H39C39 44 1 44 1 9" fill="#078565" />
    <path d="M5 9H35C35 37 5 37 5 9" fill="#f95d58" />
    <path
      d="M11 13L13 17M20 18V22M29 13L27 17"
      stroke="#592d36"
      strokeWidth="2"
    />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="96" cy="64" r="40" fill="#ffce60" />
    <Ground color="#75c9be" />
    <g transform="translate(173 5) rotate(20)">
      <path
        d="M50 58V144"
        stroke="#b07939"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <circle
        cx="50"
        cy="49"
        r="47"
        fill="#ffdd87"
        stroke="#d4914e"
        strokeWidth="4"
      />
      {[-55, -28, 0, 28, 55].map((a) => (
        <path
          key={a}
          d="M50 91V11"
          transform={`rotate(${a} 50 91)`}
          strokeWidth="2"
          stroke="#e8b45e"
        />
      ))}
    </g>
    <g transform="translate(47 19) scale(4)">{emblem}</g>
    <g transform="translate(149 103) rotate(-18) scale(1.9)">{emblem}</g>
  </>,
  "#30966a",
);
