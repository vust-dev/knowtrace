import { illustration, Ground, Hills } from "../illustration";
const emblem = (
  <>
    <g stroke="#5691b5" strokeWidth="3" strokeLinecap="round" fill="none">
      {[0, 60, 120, 180, 240, 300].map((a) => (
        <path
          key={a}
          transform={`rotate(${a} 20 20)`}
          d="M20 20V2M14 7L20 13 26 7"
        />
      ))}
    </g>
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="162" cy="84" r="77" fill="#bfdae7" />
    <Hills near="#f6fafb" far="#91bfcd" />
    <Ground color="#9fc9d9" />
    <path
      d="M194 83Q262 71 237 113Q224 129 192 123"
      fill="none"
      stroke="#c36337"
      strokeWidth="13"
    />
    <path d="M99 73H218Q211 152 176 152H138Q101 140 99 73" fill="#d46839" />
    <ellipse cx="158" cy="73" rx="60" ry="14" fill="#fff2d3" />
    <ellipse cx="158" cy="76" rx="51" ry="9" fill="#945633" />
    <path
      d="M143 55Q126 38 145 18M174 53Q158 40 176 25"
      fill="none"
      stroke="white"
      strokeWidth="6"
      strokeLinecap="round"
    />
    <path
      d="M154 130C115 102 146 90 154 107C168 89 193 106 154 130"
      fill="#ffdea5"
    />
    <g transform="translate(54 37)">{emblem}</g>
    <g transform="translate(212 16) scale(.76)">{emblem}</g>
  </>,
  "#7398bd",
);
