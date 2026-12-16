import { launchYear } from "../rules";
import { illustration, Stars, Ground } from "../illustration";
const emblem = (
  <>
    <rect x="3" y="17" width="34" height="20" rx="5" fill="#087963" />
    <path
      d="M4 21Q9 29 14 21T24 21T36 21"
      stroke="#fff2cf"
      strokeWidth="5"
      fill="none"
    />
    <path d="M20 2Q9 16 20 15Q31 16 20 2" fill="#ed9a35" />
  </>
);
export default illustration(
  emblem,
  (year) => (
    <>
      <circle cx="160" cy="86" r="78" fill="#bce8d9" />
      <Stars />
      <Ground />
      {[68, 250, 277].map((x, i) => (
        <g key={x} transform={`translate(${x} ${[52, 42, 82][i]})`}>
          <path
            d="M0 25Q-15 58 0 90"
            stroke="#579d90"
            fill="none"
            strokeWidth="2"
          />
          <ellipse
            rx="21"
            ry="26"
            fill={["#ef8860", "#f8bc47", "#35a993"][i]}
          />
          <path
            d="M-12-4Q-11-16-4-17"
            stroke="#fff"
            fill="none"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      ))}
      <rect x="85" y="94" width="150" height="60" rx="13" fill="#087963" />
      <rect x="107" y="56" width="106" height="45" rx="10" fill="#37af8d" />
      <path
        d="M90 103q10 15 20 0t20 0t20 0t20 0t20 0t20 0t20 0M112 64q8 12 16 0t16 0t16 0t16 0t16 0t16 0"
        fill="none"
        stroke="#fff5de"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <path d="M160 57V36" stroke="#ed8363" strokeWidth="9" />
      <path d="M162 9Q140 36 160 35Q175 34 162 9" fill="#ffb537" />
      <text
        x="160"
        y="93"
        textAnchor="middle"
        fill="white"
        fontSize="21"
        fontWeight="800"
      >
        {year > launchYear ? year - launchYear : launchYear}
      </text>
      <text
        x="160"
        y="140"
        textAnchor="middle"
        fill="#fff7d8"
        fontSize="21"
        fontWeight="700"
      >
        KnowTrace
      </text>
    </>
  ),
  "#09896b",
);
