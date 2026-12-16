import { illustration, Stars, Ground } from "../illustration";
const emblem = (
  <>
    <path
      d="M8 31C-4 30 1 14 10 14C14-2 33 4 32 17C43 18 41 31 32 31Z"
      fill="#4488c3"
    />
    <path
      d="M20 36V15M12 23L20 15 28 23"
      stroke="white"
      strokeWidth="4"
      fill="none"
    />
  </>
);
export default illustration(
  emblem,
  <>
    <Ground color="#a5d9de" />
    <Stars />
    <g transform="translate(91 -1) scale(3.5)">{emblem}</g>
    {[56, 201].map((x) => (
      <g key={x} transform={`translate(${x} 101)`}>
        {[32, 16, 0].map((y) => (
          <g key={y}>
            <rect y={y} width="64" height="19" rx="6" fill="#245575" />
            <ellipse cx="32" cy={y} rx="32" ry="7" fill="#65b2cb" />
            <circle cx="52" cy={y + 10} r="2" fill="#9affbb" />
          </g>
        ))}
      </g>
    ))}
    <path
      d="M123 136H197"
      stroke="#367fb1"
      strokeWidth="4"
      strokeDasharray="6 5"
    />
    <circle cx="160" cy="136" r="21" fill="#148967" />
    <path d="m150 136 7 7 14-16" stroke="white" strokeWidth="5" fill="none" />
  </>,
  "#3976aa",
);
