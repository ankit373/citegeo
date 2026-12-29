import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { INTEGRATIONS } from "../src/product/auth/integrations.js";

const TEXT = readFileSync(".env.example", "utf8");
const LINES = TEXT.split("\n");

function lineOf(key: string): number {
  return LINES.findIndex((line) => line.startsWith(`${key}=`));
}

// Fallback names such as OPENROUTER_KEY are named in a comment, not given a line.
test(".env.example names every key an integration card reads", () => {
  const keys = new Set<string>();
  for (const row of INTEGRATIONS) {
    for (const key of row.envKeys) keys.add(key);
    for (const setting of row.settings || []) keys.add(setting.envKey);
  }
  const missing = [...keys].filter((key) => !TEXT.includes(key));
  assert.deepEqual(missing, []);
});

test(".env.example lists the email and provider retry settings", () => {
  const keys = [
    "SMTP_URL",
    "SMTP_FROM",
    "PROVIDER_TIMEOUT_MS",
    "PROVIDER_HTTP_ATTEMPTS",
    "PROVIDER_RUN_ATTEMPTS",
    "PROVIDER_RETRY_BASE_MS",
  ];
  assert.deepEqual(keys.filter((key) => lineOf(key) < 0), []);
});

test("each server key sits directly under its own comment", () => {
  for (const key of ["HOST", "AUTH_PASSWORD", "REPORT_WEBHOOK_URL", "ACCESS_LOG_PATH", "SMTP_URL"]) {
    const index = lineOf(key);
    assert.ok(index > 0, `${key} is missing`);
    assert.ok(LINES[index - 1]!.startsWith("#"), `${key} has no comment above it`);
  }
  assert.equal(LINES.some((line) => line.includes("has no authentication")), false);
});
