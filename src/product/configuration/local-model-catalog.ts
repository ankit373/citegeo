import { azureOpenAIDeployments, integrationSetting, openAICompatibleBaseUrl, resolveProviderKey } from "../../config/env.js";
import type { ProductModelCatalog, ProviderModelCatalogItem } from "./model-selection-schema.js";

// Lists whatever an OpenAI-compatible endpoint advertises at /v1/models. That is
// how local heads (Claude Code, Codex, Ollama, a router) reach the workbench.
// A gateway must opt in explicitly before it can advertise its Responses API
// web-search tool; local model names alone are never evidence of that support.
function compatibleGatewayWebSearchEnabled(): boolean {
  const value = process.env.OPENAI_COMPATIBLE_WEB_SEARCH || integrationSetting("openai-compatible", "webSearch");
  return value?.trim().toLowerCase() === "true";
}

let refusedWith: number | null = null;

/** The status of the last listing the gateway refused, so a 401 is not read as zero models. */
export function localGatewayRefusal(): number | null {
  return refusedWith;
}

export class OpenAiCompatibleProductModelCatalog implements ProductModelCatalog {
  async list(): Promise<ProviderModelCatalogItem[]> {
    refusedWith = null;
    const base = openAICompatibleBaseUrl();
    if (!base) return [];
    const key = resolveProviderKey("openai-compatible");
    let response: Response;
    try {
      response = await fetch(new URL("models", base.endsWith("/") ? base : `${base}/`), {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
      });
    } catch {
      return [];
    }
    if (response.status === 401 || response.status === 403) refusedWith = response.status;
    if (!response.ok) return [];
    const payload = (await response.json()) as { data?: unknown };
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    const checkedAt = new Date().toISOString();
    return rows.flatMap((value) => {
      const row = value as Record<string, unknown>;
      if (typeof row?.id !== "string") return [];
      const note = typeof row.note === "string" ? row.note : "";
      return [{
        providerId: "openai-compatible" as const,
        modelId: row.id,
        displayName: note ? `${row.id} (${note})` : row.id,
        vendor: typeof row.owned_by === "string" ? row.owned_by : "local",
        releasedAt: null,
        available: true,
        unavailableReason: null,
        nativeWebSearchSupported: compatibleGatewayWebSearchEnabled(),
        checkedAt,
        source: "local_capability_registry" as const,
      }];
    });
  }
}

// Every configured provider in one list; a provider that is down contributes
// nothing rather than failing the whole catalogue.
export class CompositeProductModelCatalog implements ProductModelCatalog {
  constructor(private readonly catalogs: ProductModelCatalog[]) {}

  async list(): Promise<ProviderModelCatalogItem[]> {
    const results = await Promise.all(this.catalogs.map(async (catalog) => {
      try {
        return await catalog.list();
      } catch {
        return [];
      }
    }));
    return results.flat();
  }
}

// Azure has no data-plane deployment listing, so the deployments in use are
// declared through AZURE_OPENAI_DEPLOYMENTS rather than discovered.
export class AzureOpenAiProductModelCatalog implements ProductModelCatalog {
  async list(): Promise<ProviderModelCatalogItem[]> {
    const checkedAt = new Date().toISOString();
    return azureOpenAIDeployments().map((deployment) => ({
      providerId: "azure-openai" as const,
      modelId: deployment,
      displayName: `${deployment} (Azure deployment)`,
      vendor: "azure",
      releasedAt: null,
      available: true,
      unavailableReason: null,
      nativeWebSearchSupported: true,
      checkedAt,
      source: "local_capability_registry" as const,
    }));
  }
}
