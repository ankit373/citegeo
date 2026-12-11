import { html } from "../dom.js";
import { percent } from "../format.js";
import { brandIcon } from "../components/primitives.js";

export interface MatrixRow {
  key: string;
  parent: string;
  /** 0 topic, 1 subtopic, 2 prompt. Drawn as an indent, not as a separate table. */
  depth: number;
  label: string;
  /** One cell per column, aligned by index. Null means never named there. */
  shares: Array<number | null>;
  children: number;
}

export interface MatrixData {
  columns: Array<{ name: string; domain?: string | null; icon?: string | null; isTarget: boolean }>;
  rows: MatrixRow[];
}

// Columns and shares are aligned by index, so dropping a column has to drop
// the same index from every row or the grid quietly reports another brand.
export function narrowMatrix(data: MatrixData, hidden: string[]): MatrixData {
  const keep = data.columns
    .map((column, index) => ({ column, index }))
    // Cutting the reader's own column made every row read "Never named" once
    // already, so it is not something a picker is allowed to do.
    .filter(({ column }) => column.isTarget || !hidden.includes(column.name));
  return {
    columns: keep.map(({ column }) => column),
    rows: data.rows.map((row) => ({ ...row, shares: keep.map(({ index }) => row.shares[index] ?? null) })),
  };
}

/** The brands a reader may switch off, which is everyone but themselves. */
export function matrixColumnPicker(data: MatrixData, hidden: string[]): string {
  const options = data.columns.filter((column) => !column.isTarget);
  if (options.length < 2) return "";
  return `<div class="colpick">${options.map((column) => {
    const off = hidden.includes(column.name);
    return `<button type="button" class="filter${off ? "" : " active"}"`
      + ` data-matrix-column="${html(column.name)}" aria-pressed="${off ? "false" : "true"}">${html(column.name)}</button>`;
  }).join("")}</div>`;
}

/** Where a row stands against the best brand on that row. The verdict is the
 * gap, so a reader is told what to do rather than left to compare cells. */
export function rowVerdict(shares: Array<number | null>, columns: Array<{ isTarget: boolean }>): { text: string; tone: string } {
  const at = columns.findIndex((column) => column.isTarget);
  const mine = at < 0 ? null : shares[at] ?? null;
  const best = shares.reduce((top: number, share) => (share !== null && share > top ? share : top), 0);
  if (mine === null || mine === 0) return { text: "Never named", tone: "state-bad" };
  if (best <= mine) return { text: "Leading", tone: "state-ok" };
  return mine * 2 < best ? { text: "Far behind", tone: "state-bad" } : { text: "Behind", tone: "state-flag" };
}

/** Every topic against every brand the answers named, one row per topic and
 * one more for each subtopic and prompt a reader opens. */
export function topicMatrix(data: MatrixData, open: string[] = []): string {
  if (!data.rows.length || !data.columns.length) {
    return '<p class="subtle">No answer has been scored against a topic yet.</p>';
  }
  const shown = new Set(open);
  // The topic name is what the row is about and it was losing to eight share
  // columns: at the width this panel renders, 1.4fr of 9.4 left it 164px and
  // "Screener vs spreadsheets" came out as "Screener vs spr…". A percentage
  // needs far less room than a sentence does.
  const columns = `grid-template-columns:minmax(190px,2.4fr) 92px repeat(${data.columns.length},minmax(46px,1fr))`;
  const heads = data.columns.map((column) =>
    `<span class="mxhead ${column.isTarget ? "is-you" : ""}" title="${html(column.name)}">${brandIcon(column.name, column.icon)}<b>${html(column.name.length > 11 ? column.name.slice(0, 10) + "…" : column.name)}</b></span>`).join("");
  const visible = data.rows.filter((row) => !row.parent || shown.has(row.parent));
  const body = visible.map((row) => {
    const verdict = rowVerdict(row.shares, data.columns);
    const cells = row.shares.map((share, index) => {
      const target = data.columns[index]?.isTarget;
      // Mixed in oklab so the steps are even to the eye, started at 10 so a small
      // share still reads, and capped where the figure on top stays legible.
      const mix = share === null || share === 0 ? 0 : Math.round(10 + share * 42);
      const fill = mix === 0 ? "" : ` style="background:color-mix(in oklab, var(--accent) ${mix}%, transparent)"`;
      return `<span class="mxcell${target ? " is-you" : ""}"${fill}>`
        + (share === null ? '<span class="mxnone" title="Never named under this topic">&middot;</span>' : percent(share))
        + "</span>";
    }).join("");
    const opens = row.children > 0;
    return `<div class="mrow mxrow d${row.depth}" style="${columns}">`
      + `<div class="mxname">`
      + (opens
        ? `<button type="button" class="mxopen" data-matrix-open="${html(row.key)}" aria-expanded="${shown.has(row.key) ? "true" : "false"}" title="${html(row.label)}">`
          + `<span class="mxchev">${shown.has(row.key) ? "−" : "+"}</span><span class="mxlabel">${html(row.label)}</span>`
          + `<small>${row.children}</small></button>`
        : `<span class="mxflat" title="${html(row.label)}">${html(row.label)}</span>`)
      + "</div>"
      + `<span class="mcell ${verdict.tone}">${verdict.text}</span>${cells}</div>`;
  }).join("");
  return `<div class="mtable mxtable"><div class="mhead" style="${columns}"><span>Topic</span><span>Standing</span>${heads}</div>${body}</div>`;
}