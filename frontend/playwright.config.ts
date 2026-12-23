import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const baseURL = "http://127.0.0.1:18763";
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  reporter: process.env.CI ? [["dot"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  expect: { timeout: 5000 },
  webServer: {
    command: "cd ../backend && cargo run --locked --quiet",
    url: baseURL + "/api/v1/health",
    env: {
      KNOWTRACE_BIND: "127.0.0.1:18763",
      KNOWTRACE_DATA: mkdtempSync(join(tmpdir(), "knowtrace-e2e-")),
    },
  },
});
