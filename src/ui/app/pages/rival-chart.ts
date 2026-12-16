import { html, join } from "../dom.js";
import { percent, rank as rankText } from "../format.js";
import { brandIcon, pill } from "../components/primitives.js";

export interface RivalSeries {
  name: string;
  domain?: string | null;
  icon?: string | null;
  isTarget: boolean;
  /** A share off a run of one answer is nought or one for every brand, so the
   * answer count travels with it and a run too thin to read is not drawn. */
  points: Array<{ at: string; share: number; answers?: number; readable?: boolean }>;
}

/** Runs a share can be read off. A run is kept where nothing said otherwise,
 * so a caller that does not carry the flag still gets every point. */
function readableRuns(series: RivalSeries[]): RivalSeries[] {
  return series.map((row) => ({ ...row, points: row.points.filter((point) => point.readable !== false) }));
}

/** One rule for a line's colour, so the list beside the chart can key to it. */
export function seriesInk(isTarget: boolean, index: number): string {
  return isTarget ? (SERIES_INK[0] as string) : (SERIES_INK[(index % (SERIES_INK.length - 1)) + 1] as string);
}

const SERIES_INK = ["var(--accent)", "#6B8CAE", "#8B7FBF", "#6FA88A", "#B98A5E", "#A6748F"];

/** Pushes labels apart so two lines ending at the same height do not print
 * on top of each other. */
function spread(values: number[], gap: number): number[] {
  const order = values.map((y, index) => ({ y, index })).sort((left, right) => left.y - right.y);
  let last = -Infinity;
  for (const item of order) {
    if (item.y - last < gap) item.y = last + gap;
    last = item.y;
  }
  const out = values.slice();
  for (const item of order) out[item.index] = item.y;
  return out;
}

function runLabel(at: string): string {
  if (!at) return "";
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return "";
  return when.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** A brand nobody named has no series at all, and that absence is the whole
 * finding, so it is carried at zero rather than left out of the picture. */
export function withTarget(series: RivalSeries[], domain: string): RivalSeries[] {
  if (series.some((line) => line.isTarget)) return series;
  const first = series[0];
  if (!first) return series;
  return [{ name: domain, isTarget: true, points: first.points.map((point) => ({ at: point.at, share: 0 })) }, ...series];
}

export interface ChartOptions {
  /** Off when a ranked list beside the chart already names every line, which
   * gives the plot back the width the labels were using. */
  labels?: boolean;
}

export function rivalChart(series: RivalSeries[], domain: string, options: ChartOptions = {}): string {
  const named = options.labels !== false;
  // A run of one answer gives every brand a share of nought or one, and a line
  // through those draws how big the runs were rather than who is being named.
  const asked = series[0] ? series[0].points.length : 0;
  const readable = readableRuns(series);
  const runs = readable[0] ? readable[0].points.length : 0;
  const dropped = asked - runs;
  if (runs < 2) {
    return '<p class="subtle">' + (dropped
      ? `${runs} of ${asked} run(s) asked enough answers for a share to mean anything. Run the set again to see movement.`
      : "One run so far. Run again to see movement.") + "</p>";
  }

  const first = readable[0];
  if (!first) return '<p class="subtle">Nothing has been named yet.</p>';
  const drawn = withTarget(readable, domain);

  const width = 760;
  const height = 230;
  const pad = { left: 38, right: named ? 168 : 16, top: 14, bottom: 30 };
  const plot = { w: width - pad.left - pad.right, h: height - pad.top - pad.bottom };
  const x = (index: number) => pad.left + (runs === 1 ? plot.w : (index * plot.w) / (runs - 1));
  const y = (share: number) => pad.top + (1 - Math.max(0, Math.min(1, share))) * plot.h;

  const grid = [0, 0.25, 0.5, 0.75, 1].map((value) => {
    const labelled = value === 0 || value === 0.5 || value === 1;
    return join([
      `<line class="ch-grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}"></line>`,
      labelled ? `<text class="ch-tick" x="${pad.left - 8}" y="${(y(value) + 3.5).toFixed(1)}" text-anchor="end">${Math.round(value * 100)}%</text>` : "",
    ]);
  }).join("");

  const axis = join([
    `<line class="ch-axis" x1="${pad.left}" x2="${width - pad.right}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"></line>`,
    first.points.map((point, index) => {
      const anchor = index === 0 ? "start" : index === runs - 1 ? "end" : "middle";
      return `<text class="ch-tick" x="${x(index).toFixed(1)}" y="${(height - 10).toFixed(1)}" text-anchor="${anchor}">${html(runLabel(point.at))}</text>`;
    }).join(""),
  ]);

  const inkFor = (row: RivalSeries, index: number) => seriesInk(row.isTarget, index);
  const ends = spread(drawn.map((row) => y(row.points[row.points.length - 1]?.share || 0)), 15);

  const lines = drawn.map((row, index) => {
    const ink = inkFor(row, index);
    const path = row.points.map((point, at) => `${at ? "L" : "M"} ${x(at).toFixed(1)} ${y(point.share).toFixed(1)}`).join(" ");
    // The reader's own line is filled, so it reads as the subject rather than
    // as one of seven.
    const fill = row.isTarget
      ? `<path class="ch-fill" d="${path} L ${x(runs - 1).toFixed(1)} ${y(0).toFixed(1)} L ${x(0).toFixed(1)} ${y(0).toFixed(1)} Z" fill="${ink}"></path>`
      : "";
    const dots = row.points.map((point, at) =>
      `<circle class="ch-dot" data-run="${at}" cx="${x(at).toFixed(1)}" cy="${y(point.share).toFixed(1)}" r="${row.isTarget ? 4 : 3}" fill="${ink}"></circle>`).join("");
    return `${fill}<path class="ch-line" d="${path}" stroke="${ink}" stroke-width="${row.isTarget ? 2.5 : 1.5}"></path>${dots}`;
  }).join("");

  const labels = !named ? "" : drawn.map((row, index) => {
    const now = row.points[row.points.length - 1];
    const ink = inkFor(row, index);
    return join([
      `<text class="ch-name${row.isTarget ? " is-you" : ""}" x="${(width - pad.right + 10).toFixed(1)}" y="${(ends[index] as number + 3.5).toFixed(1)}" fill="${ink}">`,
      html(row.name.length > 16 ? row.name.slice(0, 15) + "\u2026" : row.name),
      `<tspan class="ch-value" dx="6">${percent(now ? now.share : null)}</tspan>`,
      "</text>",
    ]);
  }).join("");

  // One target per run, the full height of the plot, so the pointer does not
  // have to find a three pixel dot.
  const step = runs > 1 ? plot.w / (runs - 1) : plot.w;
  const hits = first.points.map((point, index) => {
    const rows = drawn
      .map((row, at) => ({ name: row.name, isTarget: row.isTarget, share: row.points[index]?.share || 0, ink: inkFor(row, at) }))
      .sort((left, right) => right.share - left.share)
      .map((row) => `${row.isTarget ? "1" : "0"}|${row.ink}|${row.name}|${percent(row.share)}`)
      .join(";");
    return join([
      `<rect class="ch-hit" data-run="${index}" data-when="${html(runLabel(point.at))}" data-rows="${html(rows)}"`,
      ` x="${(x(index) - step / 2).toFixed(1)}" y="${pad.top}" width="${step.toFixed(1)}" height="${plot.h.toFixed(1)}"></rect>`,
    ]);
  }).join("");

  const crosshair = `<line class="ch-cross" x1="0" x2="0" y1="${pad.top}" y2="${(pad.top + plot.h).toFixed(1)}"></line>`;

  return join([
    '<div class="ch-wrap">',
    `<svg class="ch" viewBox="0 0 ${width} ${height}" role="img" aria-label="Share of the answers across ${runs} runs, one line per brand">`,
    grid, axis, `${crosshair}${lines}`, labels, hits,
    "</svg>",
    '<div class="ch-tip" hidden></div>',
    "</div>",
    dropped
      ? `<p class="subtle">Drawn over the ${runs} run(s) that asked enough answers for a share to mean anything. ${dropped} more asked too few, and are in the figures below.</p>`
      : "",
  ]);
}

export interface RivalStanding {
  name: string;
  domain?: string | null;
  icon?: string | null;
  isTarget: boolean;
  share: number;
  /** Percentage points moved since the run before, or null on a first run. */
  moved: number | null;
  /** Ties share a place, so two brands level on share are both second. */
  place: number;
  ink: string;
}

/** Where every brand stands at the latest run, in order. Ranked rather than
 * charted, because a reader wants the order before they want the shape. */
export function rivalStandings(series: RivalSeries[]): RivalStanding[] {
  const scored = series
    .map((line, index) => {
      // The share is the latest run's, readable or not: it is what that run
      // said. The movement is a difference between two runs, and a run of one
      // answer can only report nought or one, so the chart leaves those out
      // and the standings beside it cannot quietly keep them.
      const points = line.points;
      const last = points[points.length - 1];
      const readable = points.filter((point) => point.readable !== false);
      const recent = readable[readable.length - 1];
      const prior = readable.length > 1 ? readable[readable.length - 2] : undefined;
      return {
        name: line.name,
        domain: line.domain ?? null,
        icon: line.icon ?? null,
        isTarget: line.isTarget,
        share: last ? last.share : 0,
        moved: recent && prior ? recent.share - prior.share : null,
        ink: seriesInk(line.isTarget, index),
      };
    })
    .sort((left, right) => right.share - left.share);
  // Competition ranking: equal shares take the same place, and the next
  // brand skips the places they used up.
  let place = 0;
  let seen = 0;
  let previous = Number.NaN;
  return scored.map((entry) => {
    seen += 1;
    if (entry.share !== previous) { place = seen; previous = entry.share; }
    return { ...entry, place };
  });
}

/** The ranked list that sits beside the chart. It doubles as the legend, so
 * no reader has to match a colour to a name. */
export function rivalRanks(standings: RivalStanding[]): string {
  if (!standings.length) return '<p class="subtle">Nothing has been named yet.</p>';
  return `<ol class="ranklist">${standings.map((entry) => join([
    `<li class="rankrow${entry.isTarget ? " is-you" : ""}">`,
    `<span class="rankplace">${entry.place}</span>`,
    brandIcon(entry.name, entry.icon, entry.ink),
    `<span class="rankname">${html(entry.name)}${entry.isTarget ? ` ${pill("You", "good")}` : ""}</span>`,
    `<span class="rankvalue">${percent(entry.share)}</span>`,
    entry.moved === null
      ? '<span class="rankmove is-flat" title="No earlier run to compare with">&middot;</span>'
      : `<span class="rankmove ${entry.moved > 0 ? "is-up" : entry.moved < 0 ? "is-down" : "is-flat"}">`
        + `${entry.moved > 0 ? "+" : ""}${Math.round(entry.moved * 1000) / 10}pp</span>`,
    "</li>",
  ])).join("")}</ol>`;
}

/** Chart on the left, standings on the right, in one card. The number a reader
 * came for is printed above the chart rather than left to be read off it. */
export function rivalPanel(series: RivalSeries[], domain: string): string {
  const standings = rivalStandings(withTarget(series, domain));
  const mine = standings.find((entry) => entry.isTarget);
  const headline = mine
    ? `<p class="figure-lead"><strong>${percent(mine.share)}</strong>`
      + `<span>${rankText(mine.place)} of ${standings.length}</span></p>`
    : "";
  return join([
    '<div class="split">',
    `<div class="split-main">${headline}${rivalChart(series, domain, { labels: false })}</div>`,
    `<div class="split-side"><h3 class="split-head">Share of voice rank</h3>${rivalRanks(standings)}</div>`,
    "</div>",
  ]);
}

/** Every run's share for every brand. The card has room for a shape and an
 * order; this is the arithmetic under both. */
export function rivalRuns(series: RivalSeries[], domain: string): string {
  const drawn = withTarget(series, domain);
  const first = drawn[0];
  if (!first || first.points.length < 2) return "";
  const ordered = rivalStandings(drawn);
  // A floor, not 0: past ten runs the shares claim every pixel, 1.5fr of
  // nothing is a zero-wide track, and the names paint over the first column.
  const columns = `grid-template-columns:minmax(150px,1.5fr) repeat(${first.points.length},minmax(58px,1fr))`;
  // Every run is in the table, including the ones the chart left out, with the
  // answer count that decides whether its column says anything.
  const heads = first.points.map((point) => {
    const size = point.answers === undefined ? "" : `<small>${point.answers}</small>`;
    return `<span${point.readable === false ? ' class="thin-run"' : ""}>${html(runLabel(point.at) || "Run")}${size}</span>`;
  }).join("");
  const body = ordered.map((entry) => {
    const line = drawn.find((row) => row.name === entry.name);
    const cells = (line ? line.points : []).map((point) =>
      `<span class="mcell${point.readable === false ? " subtle" : ""}">${percent(point.share)}</span>`).join("");
    return `<div class="mrow" style="${columns}">`
      + `<div class="mname"><strong>${html(entry.name)}</strong>${entry.isTarget ? " " + pill("You", "good") : ""}</div>`
      + `${cells}</div>`;
  }).join("");
  const thin = first.points.filter((point) => point.readable === false).length;
  return join([
    '<h3 class="panel-section">Every run, in figures</h3>',
    `<div class="mtable mscroll"><div class="mscroll-in"><div class="mhead" style="${columns}"><span>Brand</span>${heads}</div>${body}</div></div>`,
    thin ? `<p class="mlegend">The figure under each date is how many answers that run produced. ${thin} of them asked too few for a share to mean anything, and are greyed.</p>` : "",
  ]);
}