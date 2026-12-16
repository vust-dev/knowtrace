import { illustration, Hills, Flower } from "../illustration";
const emblem = (
  <>
    <Flower x={20} y={20} r={20} color="#e78920" />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="194" cy="52" r="40" fill="#ffb65d" />
    <Hills near="#5fa095" far="#a1cbbc" />
    <path d="M77 134 119 83 135 101 167 60 240 149Z" fill="#58887f" />
    <path d="M143 90 167 60 188 86 166 79Z" fill="#faf0d6" />
    {[58, 89, 225, 260].map((x, i) => (
      <Flower
        key={x}
        x={x}
        y={i % 2 ? 144 : 127}
        r={i % 2 ? 18 : 21}
        color={i % 2 ? "#f5a535" : "#e46733"}
      />
    ))}
    <path
      d="M47 41Q69 35 83 53Q96 39 119 42L82 58Z M104 27Q121 23 130 35Q141 24 157 29L130 41Z"
      fill="#365464"
    />
  </>,
  "#dc9632",
);
