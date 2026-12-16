import { illustration, Stars, Ground } from "../illustration";
const emblem = (
  <>
    <path d="M20 37C-18 13 11-6 20 10C29-6 58 13 20 37" fill="#e95769" />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="162" cy="84" r="78" fill="#ffdfd9" />
    <Stars />
    <Ground color="#efc5b8" />
    <path d="M77 78 160 20 243 78V153H77Z" fill="#be5e56" />
    <rect x="99" y="42" width="122" height="96" rx="5" fill="#fffaf0" />
    <path
      d="M124 65H195M124 79H174"
      stroke="#d7a38e"
      strokeWidth="6"
      strokeLinecap="round"
    />
    <path d="M77 78 160 124 243 78V153H77Z" fill="#ef937a" />
    <path d="M77 153 160 102 243 153Z" fill="#ffb991" />
    <g transform="translate(140 96)">{emblem}</g>
    <g transform="translate(52 33) rotate(-18) scale(.8)">{emblem}</g>
    <g transform="translate(236 10) rotate(15)">{emblem}</g>
  </>,
  "#e26471",
);
