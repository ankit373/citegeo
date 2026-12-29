import assert from "node:assert/strict";
import test from "node:test";
import { CompositeProductModelCatalog, localGatewayRefusal, OpenAiCompatibleProductModelCatalog } from "../src/product/configuration/local-model-catalog.js";
import { hasProviderKey, resolveProviderKey } from "../src/config/env.js";
import { providerStatuses } from "../src/product/configuration/provider-status.js";
import type { ProductModelCatalog, ProviderModelCatalogItem } from "../src/product/configuration/model-selection-schema.js";

function stub(items: Partial<ProviderModelCatalogItem>[]): ProductModelCatalog {
  return { list: async () => items as ProviderModelCatalogItem[] };
}

test("a local gateway model is offered as its own provider, never as OpenRouter", async () => {
  const original = globalThis.fetch;
  process.env.OPENAI_COMPATIBLE_BASE_URL = "http://127.0.0.1:9/v1";
  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({ data: [{ id: "claude-code:haiku", owned_by: "claude", note: "Claude Code CLI" }] }),
  })) as unknown as typeof fetch;
  try {
    const models = await new OpenAiCompatibleProductModelCatalog().list();
    assert.equal(models.length, 1);
    assert.equal(models[0]?.providerId, "openai-compatible");
    assert.equal(models[0]?.modelId, "claude-code:haiku");
    // A local head has no provider-native search, so it must never claim one.
    assert.equal(models[0]?.nativeWebSearchSupported, false);
  } finally {
    globalThis.fetch = original;
    delete process.env.OPENAI_COMPATIBLE_BASE_URL;
  }
});

test("a configured gateway can advertise web search for Claude Code and Codex without inferring it from their names", async () => {
  const original = globalThis.fetch;
  process.env.OPENAI_COMPATIBLE_BASE_URL = "http://127.0.0.1:9/v1";
  process.env.OPENAI_COMPATIBLE_WEB_SEARCH = "true";
  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({ data: [{ id: "codex", owned_by: "openai" }, { id: "claude-code", owned_by: "anthropic" }] }),
  })) as unknown as typeof fetch;
  try {
    const models = await new OpenAiCompatibleProductModelCatalog().list();
    assert.deepEqual(models.map((model) => model.nativeWebSearchSupported), [true, true]);
  } finally {
    globalThis.fetch = original;
    delete process.env.OPENAI_COMPATIBLE_BASE_URL;
    delete process.env.OPENAI_COMPATIBLE_WEB_SEARCH;
  }
});

test("an unreachable gateway contributes nothing instead of emptying the catalog", async () => {
  const original = globalThis.fetch;
  process.env.OPENAI_COMPATIBLE_BASE_URL = "http://127.0.0.1:9/v1";
  globalThis.fetch = (async () => { throw new Error("connection refused"); }) as unknown as typeof fetch;
  try {
    const composite = new CompositeProductModelCatalog([
      stub([{ providerId: "openrouter", modelId: "openai/gpt-4o-mini" }]),
      new OpenAiCompatibleProductModelCatalog(),
    ]);
    const models = await composite.list();
    assert.deepEqual(models.map((item) => item.modelId), ["openai/gpt-4o-mini"]);
  } finally {
    globalThis.fetch = original;
    delete process.env.OPENAI_COMPATIBLE_BASE_URL;
  }
});

test("one failing provider never discards another provider's models", async () => {
  const composite = new CompositeProductModelCatalog([
    { list: async () => { throw new Error("OpenRouter is down"); } },
    stub([{ providerId: "openai-compatible", modelId: "ollama:qwen3:0.6b" }]),
  ]);
  assert.deepEqual((await composite.list()).map((item) => item.modelId), ["ollama:qwen3:0.6b"]);
});

async function withGateway(key: string | undefined, answer: { status: number; data?: unknown }, run: (sent: Headers[]) => Promise<void>): Promise<void> {
  const original = globalThis.fetch;
  const previous = { url: process.env.OPENAI_COMPATIBLE_BASE_URL, key: process.env.OPENAI_COMPATIBLE_API_KEY };
  const sent: Headers[] = [];
  process.env.OPENAI_COMPATIBLE_BASE_URL = "http://127.0.0.1:9/v1";
  if (key === undefined) delete process.env.OPENAI_COMPATIBLE_API_KEY;
  else process.env.OPENAI_COMPATIBLE_API_KEY = key;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sent.push(new Headers(init?.headers));
    return { ok: answer.status < 300, status: answer.status, json: async () => answer.data ?? {} };
  }) as unknown as typeof fetch;
  try {
    await run(sent);
  } finally {
    globalThis.fetch = original;
    for (const [name, value] of [["OPENAI_COMPATIBLE_BASE_URL", previous.url], ["OPENAI_COMPATIBLE_API_KEY", previous.key]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("a gateway with a base URL and no key is configured, and is asked for its models without a key", async () => {
  await withGateway(undefined, { status: 200, data: { data: [{ id: "qwen3:0.6b" }] } }, async (sent) => {
    assert.equal(hasProviderKey("openai-compatible"), true);
    assert.equal(resolveProviderKey("openai-compatible"), "");
    const models = await new OpenAiCompatibleProductModelCatalog().list();
    assert.deepEqual(models.map((item) => item.modelId), ["qwen3:0.6b"]);
    assert.equal(sent[0]?.has("authorization"), false);
    const local = (await providerStatuses({ list: async () => models })).find((row) => row.providerId === "openai-compatible");
    assert.equal(local?.configured, true);
    assert.equal(local?.runnableNow, true);
  });
});

test("a gateway with a key is sent the key when its models are listed", async () => {
  await withGateway("sk-local", { status: 200, data: { data: [{ id: "gpt-4o-mini" }] } }, async (sent) => {
    await new OpenAiCompatibleProductModelCatalog().list();
    assert.equal(sent[0]?.get("authorization"), "Bearer sk-local");
  });
});

test("a gateway that refuses the key says so instead of reporting zero models", async () => {
  await withGateway("wrong", { status: 401 }, async () => {
    const catalog = new OpenAiCompatibleProductModelCatalog();
    assert.deepEqual(await catalog.list(), []);
    assert.equal(localGatewayRefusal(), 401);
    const local = (await providerStatuses(catalog)).find((row) => row.providerId === "openai-compatible");
    assert.ok(local?.detail.includes("reachable but refused the key (HTTP 401)"), local?.detail);
  });
  await withGateway("right", { status: 200, data: { data: [] } }, async () => {
    await new OpenAiCompatibleProductModelCatalog().list();
    assert.equal(localGatewayRefusal(), null);
  });
});

test("with no base URL the gateway is not configured, and the message names the base URL", async () => {
  const previous = process.env.OPENAI_COMPATIBLE_BASE_URL;
  delete process.env.OPENAI_COMPATIBLE_BASE_URL;
  try {
    assert.equal(hasProviderKey("openai-compatible"), false);
    const local = (await providerStatuses({ list: async () => [] })).find((row) => row.providerId === "openai-compatible");
    assert.equal(local?.configured, false);
    assert.ok(local?.detail.startsWith("No gateway base URL set. Point OPENAI_COMPATIBLE_BASE_URL"));
  } finally {
    if (previous !== undefined) process.env.OPENAI_COMPATIBLE_BASE_URL = previous;
  }
});
