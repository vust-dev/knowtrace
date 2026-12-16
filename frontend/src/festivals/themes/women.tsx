import { illustration, Stars, Ground } from "../illustration";
const emblem = (
  <>
    <path d="M20 38V21" stroke="#238965" strokeWidth="4" />
    <path
      d="M20 38Q4 36 4 24Q20 25 20 38Q21 26 36 24Q35 37 20 38"
      fill="#259476"
    />
    <path d="M6 4 15 10 20 2 25 10 34 4Q36 26 20 26Q4 26 6 4" fill="#e55670" />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="160" cy="88" r="79" fill="#ffddc6" />
    <Stars color="#ef9579" />
    <Ground color="#f2c0b6" />
    {[-52, -26, 0, 26, 52].map((a) => (
      <g
        key={a}
        transform={`translate(160 139) rotate(${a}) translate(-57 -122) scale(2.85)`}
      >
        {emblem}
      </g>
    ))}
    <path d="M94 108 153 161H178L224 99 160 120Z" fill="#fff5db" />
    <path
      d="M160 136Q119 100 121 139Q130 154 160 136Q203 155 198 129Q195 108 160 136"
      fill="#cc495d"
    />
    <circle cx="160" cy="137" r="10" fill="#ff9c77" />
  </>,
  "#dc5363",
);
