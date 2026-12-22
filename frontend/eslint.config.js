import tseslint from "typescript-eslint";
export default [
  { ignores: ["src/api.generated.ts"] },
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.tsx"],
    ignores: ["src/Fields.tsx", "src/main.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "antd",
              importNames: ["Input", "InputNumber", "Select", "DatePicker"],
              message: "请从 Fields 导入业务输入控件，统一关闭自动填充。",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            'JSXOpeningElement[name.name="textarea"], JSXOpeningElement[name.name="input"]:not(:has(JSXAttribute[name.name="type"][value.value="file"]))',
          message: "请使用 Fields 中的 NativeInput 或 NativeTextArea。",
        },
      ],
    },
  },
];
