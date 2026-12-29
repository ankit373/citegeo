import type { MatrixData } from "./topic-matrix.js";
import type { RivalSeries } from "./rival-chart.js";
import type { AskedSplit } from "./dashboard-panels.js";

/** Mirrors the server shapes. A type import is erased, but keeping the view's
 * types local keeps every import inside the tree the app route serves. */
export interface PositionReport { averagePosition: number | null; ranked: number; unranked: number; best: number | null; worst: number | null }
export interface AssistantLink {
  assistant: string;
  score: number | null;
  answers: number;
  sessions: number;
  engaged: number;
  quadrant: string;
}
export interface CitationStanding { rank: number | null; share: number | null; ahead: Array<{ domain: string; answers: number }>; leader: { domain: string; answers: number } | null }

// The dashboard answers: where do I stand, what moved, what would move it, who is taking ground.
// Every figure is the answer engine's own, so two screens cannot disagree.

export interface Standing {
  score: number | null;
  presenceRate: number | null;
  prominence: number | null;
  sentiment: number | null;
  answers: number;
  appearances: number;
  /** Answers that named the brand, which prominence and framing are means
   * over. Absent on a figure built before this was carried. */
  namedIn?: number | undefined;
  /** True where there are too few of those to read either as a rate. */
  tooFewAppearances?: boolean | undefined;
}

export interface NamedEntity {
  name: string;
  domain?: string | null;
  /** The mark the site declares, read by the crawl. Null when it declares none. */
  icon?: string | null;
  isTarget: boolean;
  appearances: number;
  shareOfAnswers: number | null;
  /** How early in the answer, 0 to 1. Null when no answer gave a readable order. */
  prominence?: number | null;
  /** Answers that recommended or listed this brand, and that did not. */
  positive?: number;
  negative?: number;
}

export interface Split {
  label: string;
  score: number | null;
  answers: number;
  rank: number | null;
  /** Set for markets, so one can be placed on the grid. */
  id?: string | undefined;
}

/** Search demand joined to the questions tracked here. Not AI prompt volume,
 * which nobody can observe, but real demand for the same subject. */
export interface DemandSummary {
  configured: boolean;
  pulled: boolean;
  impressions: number;
  clicks: number;
  /** Prompts search already sends traffic to and no answer names you in. */
  gaps: number;
  top: Array<{ text: string; impressions: number; position: number | null }>;
}

/** Being named is one claim. Somebody arriving because of it is another. */
export interface ArrivalSummary {
  configured: boolean;
  pulled: boolean;
  sessions: number;
  assistants: Array<{ source: string; sessions: number; engaged: number }>;
}

/** The surfaces this product cannot ask, measured by somebody else's panel. */
export interface ReachSummary {
  configured: boolean;
  surfaces: string[];
  rank: number | null;
  share: number | null;
  domains: Array<{ domain: string; answers: number; isTarget?: boolean }>;
  provenance: string;
}

export interface Move {
  title: string;
  evidence: string;
  effect: string;
}

export interface DashboardData {
  /** Empty until two runs exist, which the chart reports rather than hides. */
  rivalTrend?: RivalSeries[];
  matrix?: MatrixData | undefined;
  /** Rows the reader has opened, so an expansion survives a re-render. */
  matrixOpen?: string[] | undefined;
  /** Rival columns the reader switched off. The target is never among them. */
  matrixHidden?: string[] | undefined;
  /** What the UI must say beside any regional figure. */
  regionCaveat?: string | undefined;
  /** Visibility beside arrivals, per assistant. Two measurements, not one. */
  link?: { rows: AssistantLink[]; caveat: string } | undefined;
  demand?: DemandSummary | undefined;
  arrivals?: ArrivalSummary | undefined;
  reach?: ReachSummary | undefined;
  asked?: AskedSplit | undefined;
  domain: string;
  score: number | null;
  change: number | null;
  rank: number | null;
  overall: Standing;
  leaderboard: NamedEntity[];
  byModel: Split[];
  byRegion: Split[];
  byPersona: Split[];
  questions: number;
  measurable: number;
  absent: number;
  assistants: number;
  /** Models saved or seen, which is not the same as models that answered. */
  assistantsConfigured?: number;
  assistantsNaming: number;
  /** Null while the plan is still being built. */
  moves: Move[] | null;
  citationsUnavailable: boolean;
  citedPages: number | null;
  missingFrom: number | null;
  spark: string;
  alerts: number;
  /** Where the brand sits when it is named, which presence cannot say. */
  position?: PositionReport | undefined;
  /** Where the brand's own domain sits among the domains being cited. */
  citation?: CitationStanding | undefined;
}

export type BoardStatus = "idle" | "loading" | "ready" | "error";

/** Both reads, or the board waits. Drawn off the summary alone, every count
 * only the insights read carries came out as nought. */
export function boardStatus(home: BoardStatus, insights: BoardStatus): BoardStatus {
  if (home === "error" || insights === "error") return "error";
  return home === "ready" && insights === "ready" ? "ready" : "loading";
}

/** One run on the trend, as the insights read carries it. */
export interface ReadingPoint {
  at: string;
  score: Standing & { tooFewAnswers?: boolean | undefined };
  rank: number | null;
}