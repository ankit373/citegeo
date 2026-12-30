import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { splitLines, stripMatchingQuotes } from "../utils/text.js";
import { credentialKey, decryptSecret, type CredentialFile } from "../product/auth/credential-store.js";

const PROVIDER_ENV_KEYS: Record<string, string[]> = {
  openrouter: ["OPENROUTER_API_KEY", "OPENROUTER_KEY"],
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  gemini: ["GEMINI_API_KEY"],
  perplexity: ["PERPLEXITY_API_KEY"],
  deepseek: ["DEEPSEEK_API_KEY"],
  mistral: ["MISTRAL_API_KEY"],
  xai: ["XAI_API_KEY"],
  "openai-compatible": ["OPENAI_COMPATIBLE_API_KEY"],
  "azure-openai": ["AZURE_OPENAI_API_KEY"],
  bedrock: ["AWS_BEDROCK_SECRET_ACCESS_KEY", "AWS_SECRET_ACCESS_KEY"],
  "vertex-ai": ["GOOGLE_VERTEX_PRIVATE_KEY"],
  databricks: ["DATABRICKS_TOKEN"],
  watsonx: ["WATSONX_API_KEY"],
};

export function loadDotEnv(cwd = process.cwd()): void {
  // A browser suite that reads the developer's .env is not hermetic, and an
  // AUTH_PASSWORD there gated every fixture server into a sign-in page.
  if (process.env.SKIP_DOTENV === "1") return;
  const envPath = join(cwd, ".env");
  if (!existsSync(envPath)) return;
  const lines = splitLines(readFileSync(envPath, "utf8"));
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    const rawValue = trimmed.slice(index + 1).trim();
    const value = stripMatchingQuotes(rawValue);
    if (!process.env[key]) process.env[key] = value;
  }
}

export function providerEnvKeys(providerId: string): string[] {
  return PROVIDER_ENV_KEYS[providerId] || [];
}

export function openAICompatibleBaseUrl(): string | undefined {
  const value = process.env.OPENAI_COMPATIBLE_BASE_URL || process.env.OPENAI_COMPATIBLE_BASEURL
    || integrationSetting("openai-compatible", "baseUrl");
  return value?.trim() || undefined;
}

/** Values entered in Setup are local, owner-only configuration—not browser
 * state. Environment values still take precedence, so deployment remains
 * predictable and an operator can always take control outside the UI. */
export function integrationSetting(providerId: string, key: string): string | undefined {
  try {
    const raw = JSON.parse(readFileSync(join(productDataDir(), "integration-settings.json"), "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const provider = (raw as Record<string, unknown>)[providerId];
    if (!provider || typeof provider !== "object" || Array.isArray(provider)) return undefined;
    const value = (provider as Record<string, unknown>)[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

function storedCredentialId(envKey: string): string | undefined {
  if (envKey === "GOOGLE_SERVICE_ACCOUNT_JSON" || envKey === "GOOGLE_OAUTH_CREDENTIALS_JSON") return "google";
  return Object.entries(PROVIDER_ENV_KEYS).find(([, keys]) => keys.includes(envKey))?.[0];
}

function storedSecretValue(envKey: string): string | undefined {
  const providerId = storedCredentialId(envKey);
  const key = credentialKey();
  if (!providerId || !key) return undefined;
  try {
    const file = JSON.parse(readFileSync(join(productDataDir(), "credentials.json"), "utf8")) as CredentialFile;
    const record = file[providerId];
    return record ? decryptSecret(key, record, providerId) || undefined : undefined;
  } catch {
    return undefined;
  }
}

function envSecretValue(key: string): string | undefined {
  const direct = process.env[key];
  if (direct?.trim()) return direct.trim();
  const filePath = process.env[`${key}_FILE`];
  if (!filePath?.trim()) return storedSecretValue(key);
  try {
    const fromFile = readFileSync(filePath.trim(), "utf8").trim();
    return fromFile || undefined;
  } catch {
    return storedSecretValue(key);
  }
}

export function resolveProviderKey(providerId: string, explicitKey?: string): string {
  if (explicitKey?.trim()) return explicitKey.trim();
  const keys = providerEnvKeys(providerId);
  for (const key of keys) {
    const value = envSecretValue(key);
    if (value) return value;
  }
  // Ollama, LM Studio and local shims check no key, so the gateway runs without one.
  if (providerId === "openai-compatible" && openAICompatibleBaseUrl()) return "";
  throw new Error(`Missing API key for provider "${providerId}". Expected one of: ${keys.join(", ") || "none"}`);
}

export function hasProviderKey(providerId: string): boolean {
  if (providerId === "azure-openai") {
    return Boolean(azureOpenAIEndpoint()) && providerEnvKeys(providerId).some((key) => Boolean(envSecretValue(key)));
  }
  if (providerId === "openai-compatible") {
    return Boolean(openAICompatibleBaseUrl());
  }
  if (providerId === "bedrock") {
    return Boolean(bedrockRegion()) && Boolean(bedrockAccessKeyId())
      && providerEnvKeys(providerId).some((key) => Boolean(envSecretValue(key)));
  }
  if (providerId === "vertex-ai") {
    return Boolean(vertexProjectId()) && Boolean(vertexLocation()) && Boolean(vertexClientEmail())
      && providerEnvKeys(providerId).some((key) => Boolean(envSecretValue(key)));
  }
  if (providerId === "databricks") {
    return Boolean(databricksHost()) && providerEnvKeys(providerId).some((key) => Boolean(envSecretValue(key)));
  }
  if (providerId === "watsonx") {
    return Boolean(watsonxProjectId()) && Boolean(watsonxRegion())
      && providerEnvKeys(providerId).some((key) => Boolean(envSecretValue(key)));
  }
  return providerEnvKeys(providerId).some((key) => Boolean(envSecretValue(key)));
}

// Node binds every interface when listen() is given no host. This app has no
// authentication, so the safe default is loopback and reaching it from
// elsewhere has to be a deliberate choice.
export function serverHost(): string {
  return process.env.HOST?.trim() || "127.0.0.1";
}

export function runsDir(): string {
  return process.env.RUNS_DIR || "runs";
}

export function monitoringDataDir(): string {
  return process.env.MONITORING_DATA_DIR || "data";
}

/**
 * Product-v2 has a separate persistence boundary while the legacy monitoring
 * data remains available only for a later, explicit migration.
 */
export function productDataDir(): string {
  return process.env.PRODUCT_DATA_DIR || join(monitoringDataDir(), "product-v2");
}

/**
 * Reads in flight when a whole prefix is read. Absent lets the backend pick,
 * because a disk and a bucket are bounded by different things.
 */
export function objectReadConcurrency(): number | null {
  const raw = process.env.OBJECT_READ_CONCURRENCY?.trim();
  if (!raw) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * The answer index sits beside the settings and the locks, on local disk and
 * never in the bucket it indexes. Off returns null and every read rescans.
 */
export function answerIndexDir(): string | null {
  if ((process.env.PRODUCT_ANSWER_INDEX || "").trim().toLowerCase() === "off") return null;
  return process.env.PRODUCT_INDEX_DIR?.trim() || join(productDataDir(), "index");
}

/** Where a Chrome with remote debugging is listening, for the browser
 * engines. It drives a browser you already have open; it starts nothing. */
export function browserDebugEndpoint(): string {
  return process.env.BROWSER_DEBUG_ENDPOINT || "http://127.0.0.1:9222";
}

export function azureOpenAIEndpoint(): string | undefined {
  return envSecretValue("AZURE_OPENAI_ENDPOINT") || integrationSetting("azure-openai", "endpoint") || undefined;
}

export function azureOpenAIApiVersion(): string {
  return envSecretValue("AZURE_OPENAI_API_VERSION") || "2024-10-21";
}

// Azure exposes no data-plane deployment listing, so the deployments in use are
// declared rather than discovered.
export function azureOpenAIDeployments(): string[] {
  const raw = envSecretValue("AZURE_OPENAI_DEPLOYMENTS") || integrationSetting("azure-openai", "deployments") || "";
  return raw.split(",").map((value) => value.trim()).filter(Boolean);
}

// A Bedrock call needs four things rather than one key, so each is read on its
// own and a missing one can be named instead of read as a bad credential.
export function bedrockRegion(): string | undefined {
  return envSecretValue("AWS_BEDROCK_REGION") || envSecretValue("AWS_REGION") || undefined;
}

export function bedrockAccessKeyId(): string | undefined {
  return envSecretValue("AWS_BEDROCK_ACCESS_KEY_ID") || envSecretValue("AWS_ACCESS_KEY_ID") || undefined;
}

// Only temporary credentials carry one. Signing without it when it exists is
// rejected, so it is read rather than assumed absent.
export function bedrockSessionToken(): string | undefined {
  return envSecretValue("AWS_BEDROCK_SESSION_TOKEN") || envSecretValue("AWS_SESSION_TOKEN") || undefined;
}

// Bedrock has one regional endpoint per API: the control plane lists models and
// the runtime answers. Both are built from the region, never pasted in.
export function bedrockControlEndpoint(): string | undefined {
  const region = bedrockRegion();
  return region ? `https://bedrock.${region}.amazonaws.com` : undefined;
}

export function bedrockRuntimeEndpoint(): string | undefined {
  const region = bedrockRegion();
  return region ? `https://bedrock-runtime.${region}.amazonaws.com` : undefined;
}

// Vertex needs the project and the region as well as the key, so each is read
// on its own and a missing one can be named instead of read as a bad credential.
export function vertexProjectId(): string | undefined {
  return envSecretValue("GOOGLE_VERTEX_PROJECT_ID") || envSecretValue("GOOGLE_CLOUD_PROJECT") || undefined;
}

export function vertexLocation(): string | undefined {
  return envSecretValue("GOOGLE_VERTEX_LOCATION") || envSecretValue("GOOGLE_CLOUD_REGION") || undefined;
}

export function vertexClientEmail(): string | undefined {
  return envSecretValue("GOOGLE_VERTEX_CLIENT_EMAIL") || undefined;
}

// A PEM carries newlines that most secret stores flatten to the two characters
// backslash and n, so both spellings have to arrive at the same key.
export function vertexPrivateKey(): string | undefined {
  const raw = envSecretValue("GOOGLE_VERTEX_PRIVATE_KEY");
  return raw ? raw.split("\\n").join("\n") : undefined;
}

export function vertexTokenHost(): string {
  return process.env.GOOGLE_VERTEX_TOKEN_HOST?.trim() || "oauth2.googleapis.com";
}

// Vertex is regional: the region is part of the hostname, never pasted in.
export function vertexEndpoint(): string | undefined {
  const location = vertexLocation();
  return location ? `https://${location}-aiplatform.googleapis.com` : undefined;
}

export function databricksHost(): string | undefined {
  const raw = envSecretValue("DATABRICKS_HOST");
  if (!raw) return undefined;
  const trimmed = raw.trim().replace("http://", "https://");
  const withScheme = trimmed.startsWith("https://") ? trimmed : `https://${trimmed}`;
  return withScheme.endsWith("/") ? withScheme.slice(0, -1) : withScheme;
}

export function watsonxProjectId(): string | undefined {
  return envSecretValue("WATSONX_PROJECT_ID") || undefined;
}

export function watsonxRegion(): string | undefined {
  return envSecretValue("WATSONX_REGION") || undefined;
}

export function watsonxEndpoint(): string | undefined {
  const region = watsonxRegion();
  return region ? `https://${region}.ml.cloud.ibm.com` : undefined;
}

export function watsonxIamHost(): string {
  return process.env.WATSONX_IAM_HOST?.trim() || "iam.cloud.ibm.com";
}

// The data-plane API is versioned by date and the service rejects a call
// without one, so it is configurable but never absent.
export function watsonxApiVersion(): string {
  return process.env.WATSONX_API_VERSION?.trim() || "2024-10-10";
}

// Brand Radar is read over the public v3 API. The host is configurable so a
// test never reaches the real one, and never pasted anywhere else.
export function ahrefsEndpoint(): string {
  return process.env.AHREFS_API_ENDPOINT?.trim() || "https://api.ahrefs.com/v3";
}

export function ahrefsReportId(): string | undefined {
  return envSecretValue("AHREFS_BRAND_RADAR_REPORT") || undefined;
}
