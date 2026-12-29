import { randomUUID } from "node:crypto";
import { normalizeDomain } from "../../utils/domain.js";
import { sha256 } from "../../utils/hash.js";
import type { ProductBaseline } from "../configuration/baseline-schema.js";
import { ProductBaselineService } from "../configuration/baseline-service.js";
import { ProductProjectService } from "../projects/project-service.js";
import { ProductRecognitionFileStore } from "../recognition/recognition-store.js";
import { RecognitionReportFileStore } from "../reports/report-store.js";
import type { RecognitionReport } from "../reports/report-schema.js";
import { DOMAIN_PROTOCOL_ID, KEYWORD_PROTOCOL_ID, MATCHING_RULE_VERSION, type MeasurementProtocolSnapshot, type WatchKeyword, type WatchObject, type WatchSet } from "./measurement-schema.js";
import { KEYWORD_DISCOVERY_PROMPT_HASH, KEYWORD_DISCOVERY_SCHEMA_HASH } from "./keyword-discovery-protocol.js";
import { DOMAIN_RECOGNITION_SCHEMA_HASH } from "../recognition/recognition-prompt.js";

const DOMAIN_PROMPT_HASH = sha256("domain-recognition/v1");

function now(): string { return new Date().toISOString(); }
function normalized(value: string): string { return value.trim().toLocaleLowerCase(); }
function suggestedObjectId(projectId: string, name: string, domain: string | null): string {
  return `watch-object-${sha256(JSON.stringify({ projectId, name: normalized(name), domain: domain ? normalized(domain) : null })).slice(0, 24)}`;
}
function suggestedKeywordId(projectId: string, keyword: string): string {
  return `watch-keyword-${sha256(JSON.stringify({ projectId, keyword: normalized(keyword) })).slice(0, 24)}`;
}

function protocol(id: typeof DOMAIN_PROTOCOL_ID | typeof KEYWORD_PROTOCOL_ID, baseline: ProductBaseline): MeasurementProtocolSnapshot {
  if (id === DOMAIN_PROTOCOL_ID) {
    return { id, version: "v1", language: baseline.language, responseSchemaHash: DOMAIN_RECOGNITION_SCHEMA_HASH, promptTemplateHash: DOMAIN_PROMPT_HASH };
  }
  return {
    id,
    version: "v1",
    language: baseline.language,
    scenario: "neutral_product_selection",
    responseSchemaHash: KEYWORD_DISCOVERY_SCHEMA_HASH,
    promptTemplateHash: KEYWORD_DISCOVERY_PROMPT_HASH,
  };
}

function objectKey(name: string, domain: string | null): string { return `${normalized(name)}:${domain ? normalized(domain) : ""}`; }

function eligibleKeyword(keyword: string, objects: WatchObject[]): { eligible: boolean; reason: WatchKeyword["neutralEligibilityReason"] } {
  const candidate = normalized(keyword);
  for (const object of objects) {
    const identities = [object.name, ...object.aliases, object.domain || ""];
    if (identities.some((identity) => normalized(identity).length > 0 && candidate.includes(normalized(identity)))) {
      return { eligible: false, reason: "contains_monitored_identity" };
    }
  }
  return { eligible: true, reason: "eligible" };
}

function applyEligibility(keywords: WatchKeyword[], objects: WatchObject[]): void {
  for (const keyword of keywords) {
    const eligibility = eligibleKeyword(keyword.keyword, objects);
    keyword.neutralEligible = eligibility.eligible;
    keyword.neutralEligibilityReason = eligibility.reason;
  }
}

const MAX_ENTRY_LENGTH = 200;

function enteredText(value: string, label: string): string {
  const text = value.trim();
  if (!text) throw new Error(`A scope ${label} cannot be empty.`);
  if (text.length > MAX_ENTRY_LENGTH) throw new Error(`A scope ${label} is limited to ${MAX_ENTRY_LENGTH} characters.`);
  return text;
}

function userCompetitor(projectId: string, entry: ManualCompetitor): WatchObject {
  const name = enteredText(entry.name, "competitor name");
  const rawDomain = entry.domain?.trim() || "";
  const domain = rawDomain ? normalizeDomain(rawDomain) : null;
  if (rawDomain && !domain) throw new Error(`The scope competitor domain "${rawDomain}" is not a domain.`);
  return {
    id: suggestedObjectId(projectId, name, domain), projectId, role: domain ? "competitor" : "pending_identity", name, domain, aliases: [],
    sourceRecordIds: [], selectedAt: now(), identityState: domain ? "confirmed" : "pending", origin: "user_entered",
  };
}

function userKeyword(projectId: string, entry: string): WatchKeyword {
  const keyword = enteredText(entry, "keyword");
  const normalizedKeyword = normalized(keyword);
  return {
    id: suggestedKeywordId(projectId, normalizedKeyword), projectId, keyword, normalizedKeyword,
    sourceRecordIds: [], selectedAt: now(), neutralEligible: true, neutralEligibilityReason: "eligible", origin: "user_entered",
  };
}

export interface ManualCompetitor { name: string; domain?: string | null | undefined }

export interface WatchSetInput {
  objectIds?: string[];
  keywordIds?: string[];
  competitors?: ManualCompetitor[];
  keywords?: string[];
  repetitions?: number;
}

export interface WatchSetSuggestion {
  target: WatchObject;
  competitors: WatchObject[];
  keywords: WatchKeyword[];
  sourceReportIds: string[];
  activeWatchSetId: string | null;
}

export class ProductWatchSetService {
  constructor(
    private readonly projects: ProductProjectService,
    private readonly baselines: ProductBaselineService,
    private readonly store: import("./measurement-store.js").ProductMeasurementFileStore,
    private readonly recognition: ProductRecognitionFileStore,
    private readonly reports: RecognitionReportFileStore,
  ) {}

  async list(projectId: string): Promise<WatchSet[]> {
    await this.projects.get(projectId);
    return this.store.listWatchSets(projectId);
  }

  async get(projectId: string, watchSetId: string): Promise<WatchSet> {
    await this.projects.get(projectId);
    const value = await this.store.readWatchSet(projectId, watchSetId);
    if (!value) throw new Error("Monitoring scope was not found.");
    return value;
  }

  async suggest(projectId: string): Promise<WatchSetSuggestion> {
    const project = await this.projects.get(projectId);
    const reportRows = await this.readLatestReports(projectId);
    const active = (await this.store.listWatchSets(projectId)).find((item) => item.status === "active");
    const copied = active ? this.copyActiveScope(active, project) : { objects: [], keywords: [] };
    const target: WatchObject = copied.objects.find((item) => item.role === "target") || {
      id: suggestedObjectId(projectId, project.brandName, project.normalizedDomain), projectId, role: "target", name: project.brandName, domain: project.normalizedDomain, aliases: project.aliases,
      sourceRecordIds: [], selectedAt: now(), identityState: "confirmed",
    };
    const seenObjects = new Map<string, WatchObject>([[objectKey(target.name, target.domain), target]]);
    const seenKeywords = new Map<string, WatchKeyword>();
    for (const object of copied.objects) if (object.role !== "target") seenObjects.set(objectKey(object.name, object.domain), object);
    for (const keyword of copied.keywords) seenKeywords.set(keyword.normalizedKeyword, keyword);
    const copiedObjectKeys = new Set(seenObjects.keys());
    const copiedKeywordKeys = new Set(seenKeywords.keys());
    for (const report of reportRows) {
      for (const group of report.competitorGroups) {
        const key = objectKey(group.name, group.host);
        if (copiedObjectKeys.has(key)) continue;
        const existing = seenObjects.get(key);
        if (existing) existing.sourceRecordIds.push(...group.sourceRecordIds);
        else seenObjects.set(key, {
          id: suggestedObjectId(projectId, group.name, group.host), projectId, role: group.host ? "competitor" : "pending_identity", name: group.name, domain: group.host, aliases: [],
          sourceRecordIds: [...group.sourceRecordIds], selectedAt: now(), identityState: group.host ? "confirmed" : "pending", origin: "recognition",
        });
      }
      for (const group of report.brandKeywordGroups) {
        if (copiedKeywordKeys.has(group.normalizedKeyword)) continue;
        const existing = seenKeywords.get(group.normalizedKeyword);
        if (existing) existing.sourceRecordIds.push(...group.sourceRecordIds);
        else seenKeywords.set(group.normalizedKeyword, {
          id: suggestedKeywordId(projectId, group.normalizedKeyword), projectId, keyword: group.keyword, normalizedKeyword: group.normalizedKeyword,
          sourceRecordIds: [...group.sourceRecordIds], selectedAt: now(), neutralEligible: true, neutralEligibilityReason: "eligible", origin: "recognition",
        });
      }
    }
    const objects = [...seenObjects.values()];
    const keywords = [...seenKeywords.values()];
    applyEligibility(keywords, objects);
    return { target, competitors: objects.filter((item) => item.role !== "target"), keywords, sourceReportIds: reportRows.map((report) => report.reportId), activeWatchSetId: active?.id || null };
  }

  async createFromSuggestion(projectId: string, input: WatchSetInput): Promise<WatchSet> {
    const project = await this.projects.get(projectId);
    if (!project.activeBaselineId) throw new Error("Save a monitoring configuration before saving a monitoring scope.");
    const baseline = await this.baselines.get(projectId, project.activeBaselineId);
    const existing = await this.store.listWatchSets(projectId);
    const active = existing.find((item) => item.status === "active");
    const suggestion = await this.suggest(projectId);
    const target = suggestion.target;
    const requestedObjectIds = new Set(input.objectIds || suggestion.competitors.map((item) => item.id));
    const requestedKeywordIds = new Set(input.keywordIds || suggestion.keywords.map((item) => item.id));
    const objects = [target, ...suggestion.competitors.filter((item) => requestedObjectIds.has(item.id))];
    const keywords = suggestion.keywords.filter((item) => requestedKeywordIds.has(item.id));
    const objectKeys = new Set(objects.map((item) => objectKey(item.name, item.domain)));
    for (const entry of input.competitors || []) {
      const object = userCompetitor(projectId, entry);
      const key = objectKey(object.name, object.domain);
      if (objectKeys.has(key)) continue;
      objectKeys.add(key);
      objects.push(object);
    }
    const keywordKeys = new Set(keywords.map((item) => item.normalizedKeyword));
    for (const entry of input.keywords || []) {
      const keyword = userKeyword(projectId, entry);
      if (keywordKeys.has(keyword.normalizedKeyword)) continue;
      keywordKeys.add(keyword.normalizedKeyword);
      keywords.push(keyword);
    }
    applyEligibility(keywords, objects);
    const repetitions = input.repetitions === undefined ? active?.repetitions || 1 : input.repetitions;
    if (!Number.isInteger(repetitions) || repetitions < 1) throw new Error("Sample repetitions must be a positive integer.");
    const watchSet: WatchSet = {
      id: randomUUID(), projectId, baselineId: baseline.id, version: existing.length + 1, status: "draft", targetObjectId: target.id,
      objects, keywords, domainProtocol: protocol(DOMAIN_PROTOCOL_ID, baseline), keywordProtocol: protocol(KEYWORD_PROTOCOL_ID, baseline),
      repetitions, matchingRuleVersion: MATCHING_RULE_VERSION, createdAt: now(),
    };
    await this.store.saveWatchSet(watchSet);
    return watchSet;
  }

  async confirm(projectId: string, watchSetId: string): Promise<WatchSet> {
    const source = await this.get(projectId, watchSetId);
    if (source.status === "active") return source;
    const active = (await this.store.listWatchSets(projectId)).find((item) => item.status === "active");
    if (active) await this.store.saveWatchSet({ ...active, status: "retired", retiredAt: now() });
    const confirmed = { ...source, status: "active" as const, confirmedAt: now() };
    await this.store.saveWatchSet(confirmed);
    return confirmed;
  }

  async current(projectId: string): Promise<WatchSet> {
    await this.projects.get(projectId);
    const active = (await this.store.listWatchSets(projectId)).find((item) => item.status === "active");
    if (!active) throw new Error("Save and confirm a monitoring scope before starting a measurement.");
    return active;
  }

  private async readLatestReports(projectId: string): Promise<RecognitionReport[]> {
    const reports: RecognitionReport[] = [];
    for (const run of await this.recognition.listRuns(projectId)) {
      const list = await this.reports.list(projectId, run.id);
      const latest = list.at(-1);
      if (latest) reports.push(latest);
    }
    return reports.sort((left, right) => right.generatedAt.localeCompare(left.generatedAt));
  }

  private copyActiveScope(active: WatchSet, project: { brandName: string; normalizedDomain: string; aliases: string[] }): { objects: WatchObject[]; keywords: WatchKeyword[] } {
    const objects = active.objects.map((object) => object.role === "target"
      ? { ...object, name: project.brandName, domain: project.normalizedDomain, aliases: [...project.aliases], selectedAt: now() }
      : { ...object, aliases: [...object.aliases], sourceRecordIds: [...object.sourceRecordIds], selectedAt: now() });
    const keywords = active.keywords.map((keyword) => ({ ...keyword, sourceRecordIds: [...keyword.sourceRecordIds], selectedAt: now() }));
    return { objects, keywords };
  }
}
