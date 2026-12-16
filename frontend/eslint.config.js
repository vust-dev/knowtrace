import tseslint from "typescript-eslint";
export default [
  { ignores: ["src/api.generated.ts"] },
  ...tseslint.configs.recommended,
];
