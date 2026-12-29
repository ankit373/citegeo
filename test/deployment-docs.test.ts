import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const KNOWN = readFileSync("docs/known-issues.md", "utf8");
const DOCKER = readFileSync("docs/deployment/docker.md", "utf8");

// Both pages once told readers that sign-in and direct provider keys did not exist.
test("deployment docs describe optional auth and every provider", () => {
  for (const stale of ["There is no authentication", "OpenRouter BYOK", "no built-in authentication"]) {
    assert.equal(KNOWN.includes(stale) || DOCKER.includes(stale), false, stale);
  }
  for (const key of ["AUTH_PASSWORD", "AUTH_SECRET", "CREDENTIAL_KEY", "OPENAI_API_KEY_FILE"]) {
    assert.ok(DOCKER.includes(key), `docker.md never mentions ${key}`);
  }
  assert.ok(KNOWN.includes("AUTH_PASSWORD"));
});
