import { illustration, Hills } from "../illustration";
const emblem = (
  <>
    <path d="M20 38V16" stroke="#286953" strokeWidth="4" />
    <path d="M20 28Q0 28 2 10Q21 9 20 28" fill="#209d78" />
    <path d="M20 21Q16 3 38 2Q38 22 20 21" fill="#83b93d" />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="207" cy="52" r="32" fill="#ffca62" />
    <Hills near="#7bcab0" far="#b9dfaa" />
    <path d="M139 147 148 49H162L170 147" fill="#975a35" />
    <path d="M154 110 201 80M155 91 111 63" stroke="#975a35" strokeWidth="10" />
    <circle cx="107" cy="59" r="38" fill="#48a966" />
    <circle cx="202" cy="68" r="36" fill="#229968" />
    <circle cx="156" cy="48" r="45" fill="#78bd51" />
    <path d="M122 151Q151 123 192 151" fill="#986546" />
    <g transform="translate(61 106)">{emblem}</g>
    <g transform="translate(221 95) scale(1.4)">{emblem}</g>
  </>,
  "#168565",
);
