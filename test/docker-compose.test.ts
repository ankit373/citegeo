import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const COMPOSE = readFileSync("docker-compose.yml", "utf8");
const IGNORE = readFileSync(".dockerignore", "utf8").split("\n").map((line) => line.trim());

// Each service's block, from its two-space name line to the next one.
function services(): Map<string, string> {
  const blocks = new Map<string, string>();
  let name = "";
  for (const line of COMPOSE.split("\n")) {
    if (line.startsWith("  ") && !line.startsWith("   ") && line.trim().endsWith(":")) {
      name = line.trim().slice(0, -1);
      blocks.set(name, "");
    } else if (name) blocks.set(name, `${blocks.get(name)}${line.trim()}\n`);
  }
  return blocks;
}

test("every compose service reads .env at run time and still listens on all interfaces", () => {
  const blocks = services();
  assert.deepEqual([...blocks.keys()], ["citegeo", "citegeo-worker"]);
  for (const [name, block] of blocks) {
    assert.ok(block.includes("env_file:\n- path: .env\nrequired: false\n"), `${name} does not read .env`);
    assert.ok(block.includes('HOST: "0.0.0.0"'), `${name} lets .env move HOST to loopback`);
    assert.ok(block.includes('PORT: "8787"'), `${name} lets .env move the container port`);
  }
  assert.ok(COMPOSE.includes('"127.0.0.1:${PORT:-8787}:8787"'));
});

test(".env stays out of the build context", () => {
  assert.ok(IGNORE.includes("**/.env"));
  assert.ok(IGNORE.includes("**/.env.*"));
});
