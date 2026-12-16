import { illustration, Stars, Ground } from "../illustration";
const emblem = (
  <>
    <path
      d="M1 6Q13 3 20 10Q27 3 39 6V34Q28 31 20 37Q12 31 1 34"
      fill="#208c79"
    />
    <path d="M20 10V36" stroke="#fff4cc" strokeWidth="3" />
  </>
);
export default illustration(
  emblem,
  <>
    <circle cx="146" cy="85" r="76" fill="#ffdc91" />
    <Stars color="#e6a43b" />
    <Ground />
    <path
      d="M37 139 71 68Q122 61 160 90Q196 61 249 68L283 139Q208 131 160 162Q111 131 37 139"
      fill="#168679"
    />
    <path
      d="M48 128 76 55Q128 49 160 84Q191 48 244 55L272 128Q206 118 160 153Q111 118 48 128"
      fill="#fff9dd"
    />
    <path
      d="M160 84V153M85 77Q110 75 139 91M81 94Q110 91 135 107M76 111Q109 106 131 121"
      fill="none"
      stroke="#dcbe82"
      strokeWidth="4"
    />
    <path
      d="M206 122Q195 40 282 11Q277 65 248 78L225 80 237 86Z"
      fill="#269c87"
    />
    <path d="M191 139 259 41" stroke="#165f57" strokeWidth="4" />
  </>,
  "#148670",
);
