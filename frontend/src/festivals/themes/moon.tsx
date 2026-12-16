import { illustration, Stars, Ground, Flower } from "../illustration";
const emblem = (
  <>
    <circle cx="20" cy="20" r="18" fill="#f7bf43" />
    <circle cx="26" cy="14" r="13" fill="#ffedb3" />
  </>
);
export default illustration(
  emblem,
  <>
    <rect x="20" y="10" width="280" height="155" rx="77" fill="#24445e" />
    <Stars />
    <circle cx="160" cy="80" r="62" fill="#ffe7a4" />
    <circle
      cx="159"
      cy="80"
      r="54"
      stroke="#fff6c9"
      strokeWidth="2"
      fill="none"
    />
    <path
      d="M25 118H106M214 100H294M202 110H252"
      stroke="#9dc1bf"
      strokeWidth="5"
      strokeLinecap="round"
    />
    <Ground color="#539298" />
    <g fill="#fffdf5">
      <ellipse cx="148" cy="130" rx="32" ry="25" />
      <circle cx="168" cy="100" r="22" />
      <ellipse cx="175" cy="72" rx="7" ry="23" />
      <ellipse cx="156" cy="73" rx="8" ry="23" transform="rotate(-20 156 73)" />
      <circle cx="115" cy="127" r="11" />
    </g>
    <circle cx="178" cy="98" r="3" fill="#384762" />
    <rect x="189" y="133" width="54" height="19" fill="#c07430" rx="6" />
    <ellipse cx="216" cy="133" rx="27" ry="8" fill="#f7b849" />
    <Flower x={77} y={62} r={15} color="#f7b849" />
    <Flower x={239} y={49} r={10} color="#f7b849" />
  </>,
  "#e1a133",
);
