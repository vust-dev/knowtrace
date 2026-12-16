import { illustration, Ground } from "../illustration";
const emblem = (
  <>
    <path
      d="M20 13Q37 3 37 22Q34 40 20 36Q5 40 3 20Q3 4 20 13"
      fill="#ea6548"
    />
    <path d="M20 13Q20 0 35 2Q34 13 20 13" fill="#459450" />
  </>
);
export default illustration(
  emblem,
  <>
    <Ground />
    <rect x="52" y="17" width="218" height="126" rx="9" fill="#c48949" />
    <rect x="61" y="26" width="200" height="108" rx="4" fill="#166254" />
    <path d="M79 47H243M79 115H243" stroke="#69a592" strokeWidth="1.5" />
    <text
      x="161"
      y="94"
      textAnchor="middle"
      fill="#fff5da"
      fontWeight="700"
      fontSize="34"
    >
      谢谢老师
    </text>
    <path
      d="M122 130H153"
      stroke="white"
      strokeWidth="6"
      strokeLinecap="round"
    />
    <g transform="translate(34 83) scale(1.9)">{emblem}</g>
    <path d="M210 116H282V156H210" fill="#e89637" />
    <path d="M216 126H282M216 145H282" stroke="#fff4cb" strokeWidth="11" />
  </>,
  "#55843c",
);
