import { html, join } from "../dom.js";
import { percent, rank as rankText, score as scoreText } from "../format.js";
import { cell, nameCell, pill, row, table, tiles, type TileInput } from "../components/primitives.js";
import { loading, skeletonCard } from "../components/skeleton.js";
import type { DashboardData, Move, Split } from "./dashboard-data.js";

export interface AskedSplit {
  /** Questions that never name the brand, so being named there is earned. */
  unbranded: { prompts: number; answers: number; score: number | null; appearances: number };
  /** Questions that name the brand. Presence is given, so only the framing counts. */
  branded: { prompts: number; answers: number; sentiment: number | null };
}

/** The two halves of a prompt set measure different things. Mixing them into one
 * score is how a brand looks visible because it asked about itself. */
export function askedSplit(split: AskedSplit): string {
  const rows = [
    join([
      '<div class="asked-half">',
      `<span class="asked-label">Asked without naming you</span>`,
      `<strong class="asked-figure">${scoreText(split.unbranded.score)}</strong>`,
      `<span class="subtle">${split.unbranded.prompts} question(s), ${split.unbranded.answers} answer(s). `,
      split.unbranded.answers === 0
        ? "Nothing asked yet."
        : `Named in ${split.unbranded.appearances}. This is the number that is earned.`,
      "</span></div>",
    ]),
    join([
      '<div class="asked-half">',
      `<span class="asked-label">Asked by name</span>`,
      `<strong class="asked-figure">${split.branded.sentiment === null ? "Not judged" : percent(split.branded.sentiment)}</strong>`,
      `<span class="subtle">${split.branded.prompts} question(s), ${split.branded.answers} answer(s). `,
      split.branded.prompts === 0
        ? "None tracked. A question that names you measures how you are described, not whether you are found."
        : "Presence is given here, so only how you are described counts.",
      "</span></div>",
    ]),
  ];
  return `<div class="asked-split">${rows.join("")}</div>`;
}

export function splitRows(rows: Split[], empty: string, limit = 6): string {
  return table({
    layout: "mcols-rank",
    columns: ["", "Score", "Rank"],
    empty,
    rows: rows.slice(0, limit).map((entry) => row("mcols-rank", [
      nameCell(html(entry.label), `${entry.answers} answer(s)`),
      cell(scoreText(entry.score), entry.score === null ? "" : entry.score > 0 ? "state-ok" : "state-bad"),
      cell(rankText(entry.rank)),
    ])),
  });
}

const MOVE_EFFECTS: Record<string, string> = {
  raises_visibility: "Raises the score",
  unblocks_measurement: "Unblocks measurement",
  widens_measurement: "Widens what is measured",
};

/** An effect this view has no wording for is shown as it came, rather than
 * given a label that might be the wrong one. */
export function moveEffectLabel(effect: string): string {
  return MOVE_EFFECTS[effect] || effect;
}

export function movesList(moves: Move[] | null, limit = 3): string {
  // Null is a plan still being built, which is not a plan with nothing in it.
  if (moves === null) return loading("the plan", skeletonCard({ rows: 3, columns: "minmax(0,1fr)" }));
  if (!moves.length) return '<p class="subtle">Nothing in the archived answers points at a move that would raise the score.</p>';
  return join([
    '<ol class="dmoves">',
    moves.slice(0, limit).map((move) => `<li><strong>${html(move.title)}</strong>${move.effect ? `<span class="move-effect">${html(moveEffectLabel(move.effect))}</span>` : ""}<span class="subtle">${html(move.evidence)}</span></li>`).join(""),
    "</ol>",
    '<div class="inline-actions"><button type="button" class="button" data-page="answer-engine">The whole plan</button></div>',
  ]);
}

/** A connection that has never been pulled is not an empty result, and saying
 * so is the difference between "nothing found" and "nothing asked". */
function notPulled(what: string, page: string): string {
  return join([
    `<p class="subtle">Connected, and nothing has been read yet. ${html(what)}</p>`,
    `<div class="inline-actions"><button type="button" class="button" data-page="${html(page)}">Read it now</button></div>`,
  ]);
}

function notConnected(what: string): string {
  return join([
    `<p class="subtle">${html(what)}</p>`,
    '<div class="inline-actions"><button type="button" class="button" data-page="setup">Connect it in Setup</button></div>',
  ]);
}

export function demandPanel(data: DashboardData, limit = 4): string {
  const demand = data.demand;
  if (!demand || !demand.configured) {
    return notConnected("Nobody can observe how often a question is put to an assistant. What people type into search for the same subject is the closest honest stand-in.");
  }
  if (!demand.pulled) return notPulled("Search Console holds the last sixteen months.", "answer-engine");
  const rows = demand.top.slice(0, limit).map((row) => join([
    '<div class="mrow mcols-rank">',
    nameCell(html(row.text), row.position === null ? "not ranked" : `position ${Math.round(row.position * 10) / 10}`),
    cell(String(row.impressions)),
    cell(row.position === null ? "Not ranked" : `#${Math.round(row.position)}`),
    "</div>",
  ])).join("");
  return join([
    tiles([
      { label: "Impressions", value: String(demand.impressions), note: "for the subjects you track" },
      {
        label: "Earned in search, absent from answers",
        value: String(demand.gaps),
        note: demand.gaps ? "search sends people, no answer names you" : "none of the tracked questions",
        tone: demand.gaps ? "state-bad" : "",
      },
    ]),
    rows ? `<div class="mtable">${rows}</div>` : '<p class="subtle">No tracked question matched a search query, which is a finding about the questions rather than the site.</p>',
  ]);
}

export function arrivalsPanel(data: DashboardData, limit = 5): string {
  const arrivals = data.arrivals;
  if (!arrivals || !arrivals.configured) {
    return notConnected("Being named in an answer is one claim. Somebody arriving because of it is another, and only analytics can say.");
  }
  if (!arrivals.pulled) return notPulled("Analytics holds the last ninety days.", "answer-engine");
  if (!arrivals.sessions) {
    return '<p class="subtle">No session arrived from an assistant in the window. That is a measured nought rather than a missing figure.</p>';
  }
  const rows = arrivals.assistants.slice(0, limit).map((row) => join([
    '<div class="mrow mcols-rank">',
    nameCell(html(row.source), `${row.engaged} engaged`),
    cell(String(row.sessions)),
    cell(percent(row.sessions ? row.engaged / row.sessions : null)),
    "</div>",
  ])).join("");
  return join([
    tiles([{ label: "Sessions from an assistant", value: String(arrivals.sessions), note: "people who arrived, not mentions" }]),
    `<div class="mtable">${rows}</div>`,
  ]);
}

export function reachPanel(data: DashboardData, limit = 5): string {
  const reach = data.reach;
  if (!reach || !reach.configured) {
    return notConnected("Some assistants publish no API, so nothing here can put a question to them. A panel that already asks them can be read instead.");
  }
  const rows = reach.domains.slice(0, limit).map((row) => join([
    `<div class="mrow mcols-rank${row.isTarget ? " is-you" : ""}">`,
    nameCell(html(row.domain) + (row.isTarget ? ` ${pill("You", "good")}` : "")),
    cell(String(row.answers)),
    "</div>",
  ])).join("");
  return join([
    tiles([
      { label: "Citation rank", value: rankText(reach.rank), note: `on ${reach.surfaces.length} surface(s) nothing here can ask`, tone: reach.rank === null ? "state-bad" : "" },
      { label: "Citation share", value: percent(reach.share), note: "of the answers that carried a source", fraction: reach.share },
    ]),
    rows ? `<div class="mtable">${rows}</div>` : "",
    `<p class="subtle">${html(reach.provenance)}</p>`,
  ]);
}

const QUADRANT: Record<string, { label: string; tone: string }> = {
  working: { label: "Named, and people arrive", tone: "state-ok" },
  named_no_arrivals: { label: "Named, nobody arrives", tone: "state-flag" },
  arrivals_not_named: { label: "People arrive, never named here", tone: "state-bad" },
  absent: { label: "Asked, not named, nobody arrives", tone: "state-bad" },
  not_measurable: { label: "Not measurable", tone: "" },
};

export function assistantLinkPanel(data: DashboardData, limit = 6): string {
  const link = data.link;
  if (!link || !link.rows.length) {
    return '<p class="subtle">This needs both halves: answers asked of a provider, and analytics saying who arrived. Connect Analytics and run some prompts.</p>';
  }
  const rows = link.rows.slice(0, limit).map((entry) => {
    const verdict = QUADRANT[entry.quadrant] || { label: "Not measurable", tone: "" };
    return join([
      '<div class="mrow mcols-rank">',
      nameCell(html(entry.assistant), `${entry.answers} answer(s) asked`),
      cell(entry.score === null ? "Not measurable" : scoreText(entry.score)),
      cell(String(entry.sessions)),
      `<span class="mcell ${verdict.tone}">${html(verdict.label)}</span>`,
      "</div>",
    ]);
  }).join("");
  return join([
    '<div class="mtable">',
    '<div class="mhead mcols-rank"><span>Assistant</span><span>Visibility</span><span>Sessions</span><span>Reading</span></div>',
    rows,
    "</div>",
    `<p class="subtle">${html(link.caveat)}</p>`,
  ]);
}

export function sourcesPanel(data: DashboardData): string {
  if (data.citationsUnavailable) {
    return join([
      '<p class="subtle">No answer carried a source, so none of the source work can run. That is a property of what answered, not evidence that nobody cites you.</p>',
      '<div class="inline-actions"><button type="button" class="button" data-page="models">Turn on a grounded source</button></div>',
    ]);
  }
  if (data.citedPages === null) return '<p class="subtle">Reading the cited pages.</p>';
  const cite = data.citation;
  // Being cited at all and being cited more than the rivals are two different
  // findings, and a page count alone reports only the first.
  const standing: TileInput[] = !cite ? [] : [
    {
      label: "Citation rank",
      value: rankText(cite.rank),
      note: cite.rank === null
        ? cite.leader ? `${cite.leader.domain} is cited most` : "no domain was cited"
        : `among ${cite.ahead.length + 1} cited domains`,
      tone: cite.rank === null ? "state-bad" : cite.rank === 1 ? "state-ok" : "",
    },
    {
      label: "Citation share",
      value: percent(cite.share),
      note: cite.ahead.length === 0 ? "nobody is cited more" : `${cite.ahead[0]?.domain} is ahead`,
      fraction: cite.share,
    },
  ];
  return tiles([
    ...standing,
    { label: "Pages cited", value: String(data.citedPages), note: "read back from the answers" },
    {
      label: "You are missing from",
      value: String(data.missingFrom ?? 0),
      note: "of the pages the models read",
      fraction: data.citedPages ? (data.missingFrom ?? 0) / data.citedPages : null,
      tone: data.missingFrom ? "state-bad" : "",
    },
  ]);
}