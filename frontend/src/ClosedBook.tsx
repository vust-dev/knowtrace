/** 合上的书与露出的书签呼应连接页的书页插画，纯装饰不参与朗读。 */
export function ClosedBook() {
  return (
    <svg
      className="closed-book"
      viewBox="0 0 360 210"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="jade-cover" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#60bea0" />
          <stop offset="1" stopColor="#08735f" />
        </linearGradient>
        <linearGradient id="book-paper">
          <stop stopColor="#e0dcbc" />
          <stop offset=".25" stopColor="#fffdf0" />
          <stop offset="1" stopColor="#eee8cc" />
        </linearGradient>
        <radialGradient id="book-shadow">
          <stop stopColor="#135442" stopOpacity=".2" />
          <stop offset="1" stopColor="#135442" stopOpacity="0" />
        </radialGradient>
        <pattern
          id="book-dots"
          width="9"
          height="9"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="1" cy="1" r=".9" fill="#5baf91" opacity=".25" />
        </pattern>
      </defs>
      <ellipse cx="180" cy="102" rx="135" ry="81" fill="url(#book-dots)" />
      <ellipse cx="185" cy="163" rx="117" ry="27" fill="url(#book-shadow)" />
      <g stroke="#a6d7c6" strokeWidth=".9">
        <path
          d="m55 122 113 60 137-72M62 94l116-60 122 63"
          strokeDasharray="3 5"
        />
        <circle cx="55" cy="122" r="3" fill="#f5d38a" />
        <circle cx="305" cy="110" r="3" fill="#f5d38a" />
      </g>
      <g className="book-volume" strokeLinejoin="round">
        <path
          d="m88 108 85-43 104 54v6l-86 46q-4 2-9-1l-94-50Z"
          fill="#065e50"
        />
        <path
          d="m93 111 87 47q6 4 11 1l81-43v-21L93 88Z"
          fill="url(#book-paper)"
        />
        <path d="m190 160 84-45 3 4-87 47-4-4Z" fill="#fcfae7" />
        <path
          d="m196 145 73-39m-69 43 71-38m-63 39 55-29"
          stroke="#c9bd92"
          opacity=".62"
        />
        <path d="m226 131 15-8 17 18 1 15-10-2-6 10-2-16Z" fill="#d39b39" />
        <path d="m226 131 15-8 17 18-15 8Z" fill="#ffd379" />
        <path d="m90 86 98 52v29l-98-52q-11-6 0-29Z" fill="#086f5d" />
        <path d="m90 94 96 51m-97-36 96 51" stroke="#53ad93" />
        <path
          d="m107 95q-6 8-2 27m62 6q-6 9-2 26"
          stroke="#f1cd7a"
          strokeWidth="3"
        />
        <path
          d="m87 86 84-44q3-2 7 0l97 51q5 3 0 6l-83 44q-4 2-8 0L87 92q-5-3 0-6Z"
          fill="#096f5d"
        />
        <path
          d="m87 83 84-44q3-2 7 0l97 51q5 3 0 6l-83 44q-4 2-8 0L87 89q-5-3 0-6Z"
          fill="url(#jade-cover)"
          stroke="#328f79"
        />
        <path
          d="m110 82 65-34 87 46-65 34Z"
          stroke="#f3dda2"
          strokeWidth="1.2"
        />
        <path d="m99 91 96 51" stroke="#086752" opacity=".5" />
        <g
          transform="matrix(1 .53 -1 .53 186 88)"
          stroke="#ffedb7"
          strokeLinecap="round"
        >
          <path d="M0 18V-12m0 17 10-10M0 11l-9-10" strokeWidth="1.8" />
          <path
            d="M0-5Q-12-17 0-24 12-17 0-5M6-1Q6-14 17-13 18-4 6-1M-5 6Q-17 6-16-6-6-6-5 6"
            fill="#ffe6a0"
          />
        </g>
      </g>
      <g className="book-leaf" transform="translate(267 46)">
        <path d="M0 13Q-7-4 19-11 19 11 0 13" fill="#62b697" />
        <path d="M-4 19Q2 7 13-4" stroke="#248971" strokeLinecap="round" />
      </g>
      <g className="book-leaf" transform="translate(79 57) rotate(-85)">
        <path d="M0 9Q-7-3 14-8 14 8 0 9" fill="#e5b863" />
        <path d="M-3 13 9-3" stroke="#bc903d" strokeLinecap="round" />
      </g>
      <path
        d="M116 30v12m-6-6h12m161 99v10m-5-5h10M68 89v7m-3.5-3.5h7"
        stroke="#d5a447"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
