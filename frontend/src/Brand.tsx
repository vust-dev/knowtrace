import { Decoration } from "./festivals/Festivals";
export function Brand() {
  return (
    <strong className="brand">
      <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
        <rect width="32" height="32" rx="9" fill="#087963" />
        <path
          d="M8 8v16m2-7L23 7M14 14l10 10"
          stroke="white"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <circle cx="23" cy="8" r="3.6" fill="#b4efbf" />
      </svg>
      <Decoration slot="mark" />
      KnowTrace
    </strong>
  );
}
