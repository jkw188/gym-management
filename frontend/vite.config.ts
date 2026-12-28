/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// testTimeout: test đầu tiên của một file nạp cả App (mọi trang) khi bộ nhớ đệm còn trống; trên CI hoặc máy chậm
// việc này vượt mức 5 giây mặc định dù test đúng. 20 giây vẫn đủ ngắn để bắt test treo thật.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  test: { testTimeout: 20_000 },
});
