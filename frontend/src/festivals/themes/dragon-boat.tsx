import { illustration } from "../illustration";
const emblem = (
  <>
    <path
      d="M3 28 15 6Q20-1 25 6L37 28Q40 37 30 37H10Q0 37 3 28"
      fill="#339366"
    />
    <path d="M3 25 32 16M16 21 26 37" stroke="#ffdf89" strokeWidth="4" />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="193" cy="74" r="61" fill="#ffda86" />
    <path
      d="M8 130Q62 101 159 127T312 126Q269 179 126 161T8 130"
      fill="#55bcaf"
    />
    <path
      d="M33 79Q58 107 218 90L240 44 287 70 282 86 248 81Q237 130 197 132H86Q56 131 33 79"
      fill="#16886a"
    />
    <path
      d="M58 108Q145 130 236 106"
      stroke="#ffcb56"
      strokeWidth="6"
      fill="none"
    />
    <path
      d="M242 51 208 19 216 51 201 65 228 72M267 62 268 47 284 68"
      fill="#ea6e32"
    />
    <circle cx="254" cy="63" r="8" fill="white" />
    <circle cx="257" cy="63" r="4" />
    {[78, 125, 172].map((x) => (
      <g key={x} transform={`translate(${x} 64)`}>
        {emblem}
        <path
          d="M11 40 -13 74"
          stroke="#a06131"
          strokeWidth="7"
          strokeLinecap="round"
        />
      </g>
    ))}
    <path
      d="M52 146Q67 134 88 146T130 146M195 145Q221 131 256 143"
      stroke="#e9fffd"
      fill="none"
      strokeWidth="4"
    />
  </>,
  "#148472",
);
