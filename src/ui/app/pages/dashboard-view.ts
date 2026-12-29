import { html, join } from "../dom.js";
import { percent } from "../format.js";
import { bar, brandIcon, cell, nameCell, pill, row, section, table, tiles, type TileInput } from "../components/primitives.js";
import { loading, skeletonCard, skeletonTiles } from "../components/skeleton.js";
import { match, type Loadable } from "../loadable.js";
import { panelLayout } from "../components/reorder.js";
import { regionMap, type RegionCell } from "./region-map.js";
import { arrivalsPanel, askedSplit, assistantLinkPanel, demandPanel, movesList, reachPanel, sourcesPanel, splitRows } from "./dashboard-panels.js";
import type { DashboardData, NamedEntity, PositionReport, ReadingPoint, Split, Standing } from "./dashboard-data.js";
import { matrixColumnPicker, narrowMatrix, topicMatrix } from "./topic-matrix.js";
import { rivalPanel, rivalRuns } from "./rival-chart.js";

export interface Headline {
  standing: Standing;
  change: number | null;
  rank: number | null;
  /** The run the figure was read off, or null for the whole archive. */
  at: string | null;
}

/** The figure, its move and its rank, all off the run the move ends at. The
 * archive's score beside a run-to-run move put 2 next to a rise of 2.9. */
export function headline(insights: {
  overall: Standing;
  rank: number | null;
  trend: { change: number | null; points: ReadingPoint[] };
}): Headline {
  const readable = insights.trend.points.filter((point) => point.score.score !== null && !point.score.tooFewAnswers);
  const last = readable[readable.length - 1];
  if (!last) return { standing: insights.overall, change: null, rank: insights.rank, at: null };
  return { standing: last.score, change: insights.trend.change, rank: last.rank, at: last.at };
}

/** The four figures the score is built from, never the composite alone. */
export function heroStats(standing: Standing, position?: PositionReport | undefined): string {
  const stat = (label: string, value: string, note: string): string =>
    `<div class="hero-stat"><span>${html(label)}</span><strong>${html(value)}</strong><small>${html(note)}</small></div>`;
  // Presence counts the answers naming you. Position says where in them, and a
  // brand named last in every answer looks the same as a leader without it.
  const place = !position || position.averagePosition === null
    ? stat("Average position", "Not named", position && position.unranked > 0
        ? `${position.unranked} questions named someone else`
        : "no question resolved a place")
    : stat(
        "Average position",
        String(position.averagePosition),
        `best ${position.best}, worst ${position.worst}, over ${position.ranked} questions`,
      );
  // Prominence and framing are means over the answers that named the brand. On
  // a handful of those, 100% beside "Not named" is two true figures reading as
  // a contradiction, and the big one reads as a win.
  const named = standing.namedIn === undefined ? standing.appearances : standing.namedIn;
  const thin = standing.tooFewAppearances === true;
  const over = (value: number | null, note: string): [string, string] => {
    if (!named) return [percent(null), "nothing named, so nothing judged"];
    if (thin) return ["Too few", `${named} appearance(s) cannot be read as a rate`];
    return [percent(value), note];
  };
  const prominence = over(standing.prominence, "how early you appear");
  const sentiment = over(standing.sentiment, "recommended or listed");
  return join([
    '<div class="hero-stats">',
    stat("Presence", percent(standing.presenceRate), `${standing.appearances} of ${standing.answers} named you`),
    place,
    stat("Prominence", prominence[0], prominence[1]),
    stat("Sentiment", sentiment[0], sentiment[1]),
    "</div>",
  ]);
}

export function summaryTiles(data: DashboardData): string {
  const rows: TileInput[] = [
    {
      label: "Questions tracked",
      value: String(data.questions),
      note: `${data.measurable} can measure visibility`,
      fraction: data.questions ? data.measurable / data.questions : null,
    },
    {
      label: "Never named in",
      value: String(data.absent),
      note: data.absent ? "answered, and you were not named once" : "every answered question named you",
      fraction: data.questions ? data.absent / data.questions : null,
      tone: data.absent ? "state-bad" : "state-ok",
    },
    {
      label: "Assistants asked",
      value: String(data.assistants),
      note: `${data.assistantsNaming} named you at least once`
        + (data.assistantsConfigured && data.assistantsConfigured > data.assistants
          ? `. ${data.assistantsConfigured - data.assistants} more never answered`
          : ""),
      fraction: data.assistants ? data.assistantsNaming / data.assistants : null,
    },
    {
      label: "Needs attention",
      value: String(data.alerts),
      note: data.alerts ? "see below" : "nothing right now",
      tone: data.alerts ? "state-flag" : "",
    },
  ];
  return tiles(rows);
}

/** Share of the answers, drawn against the strongest so the gap is the length
 * of the bar rather than a number to be compared by eye. */
export function leaderboardBars(rows: NamedEntity[], limit = 6): string {
  if (!rows.length) return '<p class="subtle">No organisation has been named yet.</p>';
  const top = rows.slice(0, limit);
  const most = Math.max(1, ...top.map((entry) => entry.appearances));
  return `<div class="dbars">${top.map((entry) => join([
    `<div class="dbar${entry.isTarget ? " is-you" : ""}">`,
    `<span class="dbar-name">${html(entry.name)}${entry.isTarget ? ` ${pill("You", "good")}` : ""}</span>`,
    `<span class="dbar-track"><i style="width:${Math.round(entry.appearances / most * 100)}%"></i></span>`,
    `<span class="dbar-value">${entry.appearances} · ${percent(entry.shareOfAnswers)}</span>`,
    "</div>",
  ])).join("")}</div>`;
}

/** The same brands as the bars, with the three things a bar cannot carry:
 * how early each one appears, and how it is spoken about. */
export function brandsTable(rows: NamedEntity[], limit = 8): string {
  return table({
    layout: "mcols-brand",
    columns: ["Brand", "Named in", "Share", "Prominence", "Described"],
    empty: "No organisation has been named yet.",
    rows: rows.slice(0, limit).map((entry) => {
      const judged = (entry.positive || 0) + (entry.negative || 0);
      // Every count opens the answers it counted, because a number nobody can
      // check is the thing this tool exists not to print.
      const open = (label: string, tone: string, klass = "") =>
        `<button type="button" class="mcell countlink ${klass}" data-brand-evidence="${html(entry.name)}" data-brand-tone="${tone}"`
        + ` title="Open the archived answers behind this">${label}</button>`;
      const described = judged === 0
        ? cell("not judged", "state-flag")
        : entry.negative
          ? open(`${entry.positive || 0} positive · ${entry.negative} negative`, "")
          : open(`${entry.positive || 0} positive`, "positive", "state-ok");
      return row("mcols-brand", [
        nameCell(`${brandIcon(entry.name, entry.icon)}<span>${html(entry.name)}</span>`, entry.isTarget ? "You" : ""),
        open(String(entry.appearances), ""),
        cell(percent(entry.shareOfAnswers)),
        cell(entry.prominence === null || entry.prominence === undefined ? "not readable" : percent(entry.prominence)),
        described,
      ]);
    }),
  });
}

/** Held while the figures arrive, in the shape they will take, so the page
 * does not jump when they land. */
export function dashboardSkeleton(): string {
  return join([
    loading("the dashboard", skeletonTiles(4)),
    '<div class="dgrid">',
    section({ title: "What would move this", body: skeletonCard({ rows: 3, columns: "minmax(0,1fr)" }) }),
    section({ title: "Who the answers name", body: skeletonCard({ rows: 5, columns: "minmax(0,1fr)" }) }),
    "</div>",
  ]);
}

export interface Panel {
  id: string;
  title: string;
  blurb: string;
  body: string;
  /** What the card had to leave out. Opening a panel is a deep dive, so it
   * carries the whole set and the figures under it, not the same view larger. */
  detail: string;
  /** The same figures as a table, for panels drawn as a chart. */
  table?: string | undefined;
  wide?: boolean;
}

export type PanelView = "chart" | "table";

/** A panel with no table stays as it is, so asking for one never blanks it. */
export function panelBody(panel: Panel, view: PanelView): string {
  return view === "table" && panel.table ? panel.table : panel.body;
}

export function panelToggle(panel: Panel, view: PanelView): string {
  if (!panel.table) return "";
  const button = (value: PanelView, label: string): string =>
    `<button type="button" class="filter${view === value ? " active" : ""}"`
    + ` data-panel-view="${html(panel.id)}" data-panel-view-mode="${value}"`
    + ` aria-pressed="${view === value ? "true" : "false"}">${label}</button>`;
  return `<div class="panel-views">${button("chart", "Chart")}${button("table", "Table")}</div>`;
}

/** Every dashboard panel, once. The grid draws them in the reader's order and
 * the side pane draws one of them at full width, from the same list. */
function regionCells(rows: Split[]): RegionCell[] {
  return rows.map((row) => ({
    regionId: row.id || "",
    label: row.label,
    score: row.score,
    rank: row.rank,
    answers: row.answers,
  }));
}

/* Three layers, after the published pattern: a summary, then the panels that
   explain it, then everything else on demand. Fourteen panels open at once is
   the data dump the pattern exists to prevent. */
export const DECISION_PANELS = ["moves", "trend", "topics", "named"];

export function dashboardPanels(data: DashboardData): Panel[] {
  const every = Number.MAX_SAFE_INTEGER;
  const matrix = data.matrix || { columns: [], rows: [] };
  const narrowed = narrowMatrix(matrix, data.matrixHidden || []);
  const rivals = data.rivalTrend || [];
  return [
    { id: "moves", title: "Recommendations", blurb: "The strongest levers, read off the answers.", body: movesList(data.moves), detail: movesList(data.moves, every) },
    { id: "trend", title: "Share of voice", blurb: "Every brand on one axis, so a gap that is closing looks different from one that is not.", body: rivalPanel(rivals, data.domain), detail: rivalPanel(rivals, data.domain) + rivalRuns(rivals, data.domain), table: rivalRuns(rivals, data.domain), wide: true },
    { id: "topics", title: "Topics by competitor", blurb: "Every topic against every brand the answers named. Open a row for its subtopics and the questions under them.", body: matrixColumnPicker(matrix, data.matrixHidden || []) + topicMatrix(narrowed, data.matrixOpen || []), detail: matrixColumnPicker(matrix, data.matrixHidden || []) + topicMatrix(narrowed, narrowed.rows.map((row) => row.key)), wide: true },
    { id: "named", title: "Brand mentions", blurb: "You against everyone else the answers named.", body: leaderboardBars(data.leaderboard), detail: leaderboardBars(data.leaderboard, every), table: brandsTable(data.leaderboard) },
    { id: "described", title: "Sentiment by brand", blurb: "Where each brand appears in the answer, and how it is spoken about.", body: brandsTable(data.leaderboard), detail: brandsTable(data.leaderboard, every), wide: true },
    { id: "asked", title: "Branded and unbranded", blurb: "A question that names you cannot show whether you are found. The two are counted apart.", body: data.asked ? askedSplit(data.asked) : '<p class="subtle">Nothing asked yet.</p>', detail: data.asked ? askedSplit(data.asked) : '<p class="subtle">Nothing asked yet.</p>' },
    { id: "models", title: "By AI platform", blurb: "Who was asked, and how each one answered.", body: splitRows(data.byModel, "No assistant has answered yet."), detail: splitRows(data.byModel, "No assistant has answered yet.", every) },
    { id: "regions", title: "By market", blurb: "Fills in once a run states more than one.", body: regionMap(regionCells(data.byRegion), data.regionCaveat || ""), detail: regionMap(regionCells(data.byRegion), data.regionCaveat || "") + splitRows(data.byRegion, "Every answer was asked without a market stated.", every), table: splitRows(data.byRegion, "Every answer was asked without a market stated."), wide: true },
    { id: "personas", title: "By persona", blurb: "Fills in once a run asks on behalf of more than one.", body: splitRows(data.byPersona, "Every answer was asked on nobody\u2019s behalf."), detail: splitRows(data.byPersona, "Every answer was asked on nobody\u2019s behalf.", every) },
    { id: "sources", title: "Cited sources", blurb: "The pages the answers actually read.", body: sourcesPanel(data), detail: sourcesPanel(data) },
    { id: "demand", title: "What people actually search", blurb: "Nobody can observe how often a question is put to an assistant. Search demand for the same subject is the closest honest stand-in.", body: demandPanel(data), detail: demandPanel(data, every), wide: true },
    { id: "arrivals", title: "Who arrived from an assistant", blurb: "Being named is one claim. Somebody arriving because of it is another.", body: arrivalsPanel(data), detail: arrivalsPanel(data, every) },
    { id: "link", title: "Named there, arriving from there", blurb: "Visibility is measured by asking a provider API. Arrivals are counted from the assistant people use. Side by side, not one explaining the other.", body: assistantLinkPanel(data), detail: assistantLinkPanel(data, every), wide: true },
    { id: "reach", title: "Where you stand where we cannot ask", blurb: "Some assistants publish no API. This is the same citation standing, read from a panel that already asks them.", body: reachPanel(data), detail: reachPanel(data, every) },
  ];
}

/** The width controls and the remove, shown only while the board is being
 * arranged, so a card a reader is only looking at carries nothing extra. */
function panelTools(id: string, span: number): string {
  const width = (value: number, label: string) =>
    `<button type="button" class="ptool${span === value ? " is-on" : ""}" data-panel-span="${html(id)}:${value}"`
    + ` title="${html(label)}" aria-pressed="${span === value ? "true" : "false"}">${html(label)}</button>`;
  return `<div class="ptools">${width(1, "1")}${width(2, "2")}${width(0, "Full")}`
    + `<button type="button" class="ptool is-drop" data-panel-hide="${html(id)}" title="Take this off the board">Remove</button></div>`;
}

export function dashboardBody(held: Loadable<DashboardData>, editing = false, views: Record<string, PanelView> = {}, opened: string[] = []): string {
  return match(held, {
    loading: () => dashboardSkeleton(),
    error: (error) => `<div class="warning-box">${html(error)}</div>`,
    ready: (data) => {
      const panels = dashboardPanels(data);
      const byId = new Map(panels.map((panel) => [panel.id, panel]));
      const layout = panelLayout(panels.map((panel) => panel.id));
      const drawn = layout.order.map((id) => {
        const panel = byId.get(id);
        if (!panel) return "";
        if (!editing && layout.hidden.includes(id)) return "";
        // A panel that declared itself wide keeps that as its default width,
        // and a width the reader chose overrides it.
        const span = layout.spans[id] ?? (panel.wide ? 0 : 1);
        const view: PanelView = views[id] === "table" ? "table" : "chart";
        const toggle = panelToggle(panel, view);
        const diagnostic = !editing && !DECISION_PANELS.includes(id);
        return section({
          id: panel.id,
          title: panel.title,
          blurb: panel.blurb,
          body: panelBody(panel, view),
          span,
          off: layout.hidden.includes(id),
          ...(diagnostic ? { folded: !(opened || []).includes(id) } : {}),
          ...(editing
            ? { aside: panelTools(id, span) }
            : { open: panel.id, ...(toggle ? { aside: toggle } : {}) }),
        });
      }).join("");
      return join([
        summaryTiles(data),
        editing ? '<p class="subtle boardnote">Drag a card to move it, set its width, or take it off the board. The arrangement is yours and stays in this browser.</p>' : "",
        '<div class="dgrid">', drawn, "</div>",
      ]);
    },
  });
}

export { bar };