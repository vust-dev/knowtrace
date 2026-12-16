import { illustration, Stars } from "../illustration";
const emblem = (
  <>
    <path d="M20 2V39" stroke="#a33222" strokeWidth="5" />
    <rect x="6" y="6" width="28" height="24" rx="9" fill="#da4025" />
    <ellipse cx="20" cy="18" rx="8" ry="12" fill="#ff8d36" />
    <path d="M11 6H29M11 30H29" stroke="#ffd362" strokeWidth="4" />
  </>
);
export default illustration(
  emblem,
  <>
    <rect x="22" y="11" width="276" height="151" rx="75" fill="#30476d" />
    <circle cx="160" cy="59" r="39" fill="#ffecb5" />
    <Stars />
    {[62, 104, 216, 258].map((x, i) => (
      <g key={x} transform={`translate(${x} 0)`}>
        <path d="M0 12V48" stroke="#ca6b44" strokeWidth="2" />
        <g transform={`translate(-22 ${[36, 13, 13, 36][i]}) scale(1.1)`}>
          {emblem}
        </g>
      </g>
    ))}
    <path d="M78 111Q91 177 160 167Q229 177 242 111Z" fill="#db5343" />
    <ellipse
      cx="160"
      cy="111"
      rx="82"
      ry="23"
      fill="#ffdfa9"
      stroke="#fff2ca"
      strokeWidth="5"
    />
    {[115, 139, 166, 196].map((cx, i) => (
      <circle
        key={cx}
        cx={cx}
        cy={[111, 99, 112, 102][i]}
        r="16"
        fill="#fffefa"
        stroke="#ffdaaf"
        strokeWidth="2"
      />
    ))}
    <path
      d="M96 139Q160 166 224 139"
      stroke="#ffce5e"
      fill="none"
      strokeWidth="4"
    />
  </>,
  "#dc5026",
);
