// Cấu hình ESLint dùng chung. Chạy từ thư mục gốc, xem README mục "Lint và quét secret".
import js from "@eslint/js";
import globals from "globals";
import hooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/dist/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser, ...globals.jest } },
    rules: {
      // Tiền tố "_" là chủ ý: `_query` để ValidationPipe kiểm tra query rỗng, `_hash` để loại trường nhạy cảm.
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // Mã chủ động dò ký tự điều khiển trong dữ liệu nhập để từ chối.
      "no-control-regex": "off",
    },
  },
  { files: ["frontend/src/**/*.{ts,tsx}"], plugins: { "react-hooks": hooks }, rules: hooks.configs.recommended.rules },
);
