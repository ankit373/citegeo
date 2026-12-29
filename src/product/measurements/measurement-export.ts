import { toCsv } from "../insights/csv.js";
import type { MeasurementMetricPoint, WatchSet } from "./measurement-schema.js";

const COLUMNS = [
  "metric", "model", "model_name", "web_search_mode", "object", "comparison_object", "keyword", "run_id", "observed_at",
  "numerator", "denominator", "value", "value_unit", "point_state", "planned", "failed", "probe_ids",
];

// A point with no analyzable samples keeps value null, so its cell is empty, never 0.
export function measurementStatsCsv(points: MeasurementMetricPoint[], scopes: Map<string, WatchSet>): string {
  const rows = points.map((point) => {
    const scope = scopes.get(point.runId);
    const objectName = (id: string | null) => id === null ? null : scope?.objects.find((item) => item.id === id)?.name || id;
    const keyword = point.keywordId === null ? null : scope?.keywords.find((item) => item.id === point.keywordId)?.keyword || point.keywordId;
    return [
      point.metric, point.modelId, point.modelDisplayName, point.webSearchMode, objectName(point.objectId), objectName(point.comparisonObjectId), keyword,
      point.runId, point.observedAt, point.numerator, point.denominator, point.value, point.valueUnit, point.pointState, point.planned, point.failed, point.sampleIds,
    ];
  });
  return toCsv({ columns: COLUMNS, rows });
}
