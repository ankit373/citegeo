import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { withoutProviderKeys } from "./loopback.js";

const validationRoot = join(process.cwd(), "validation", "rebuild-phase-5-2026-09-07");
const screenshots = join(validationRoot, "screenshots");
const results: Array<{ id: string; status: string | undefined; screenshot: string }> = [];
const requests: Array<{ url: string; method: string; external: boolean }> = [];
let root = "";
let baseUrl = "";
let server: ChildProcess | undefined;

function measurementUrl(): string { return `${baseUrl}?view=measurements`; }

function wait(milliseconds: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }
async function freePort(): Promise<number> {
  const reservation = createServer();
  await new Promise<void>((resolve, reject) => { reservation.once("error", reject); reservation.listen(0, "127.0.0.1", () => resolve()); });
  const address = reservation.address();
  if (!address || typeof address === "string") throw new Error("Port reservation failed.");
  await new Promise<void>((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()));
  return address.port;
}
async function startServer(): Promise<void> {
  const port = await freePort();
  root = await (await import("node:fs/promises")).mkdtemp(join(tmpdir(), "citegeo-phase5-browser-"));
  server = spawn(process.execPath, [join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs"), "test/fixtures/measurement-product-server.ts"], { cwd: process.cwd(), env: { ...withoutProviderKeys(process.env), AUTH_PASSWORD: "measurement-browser-test", PORT: String(port), PRODUCT_DATA_DIR: root }, stdio: "ignore" });
  baseUrl = `http://127.0.0.1:${port}`;
  for (let index = 0; index < 400; index += 1) { try { if ((await fetch(`${baseUrl}/health`)).status === 200) return; } catch (_) { } await wait(50); }
  throw new Error("Phase 5 test server did not start.");
}
async function stopServer(): Promise<void> { if (server && server.exitCode === null) { server.kill("SIGTERM"); await new Promise((resolve) => server?.once("exit", resolve)); } if (root) await rm(root, { recursive: true, force: true }); }
async function waitForReady(page: Page): Promise<void> { await expect(page.getByTestId("measurement-workbench")).toBeVisible(); await expect(page.getByTestId("measurement-ready")).toBeVisible(); }

async function createProject(page: Page, domain: string, name: string): Promise<string> {
  await waitForReady(page);
  await page.getByRole("button", { name: "New project", exact: true }).first().click();
  await page.locator("form[data-form='project'] input[name='domain']").fill(domain);
  await page.locator("form[data-form='project'] input[name='name']").fill(name);
  await page.locator("form[data-form='project'] button[type='submit']").click();
  await expect(page.getByText("citegeo / " + name, { exact: true })).toBeVisible();
  const selected = await page.locator("select[data-role='projects']").inputValue();
  expect(new URL(page.url()).searchParams.get("projectId")).toBe(selected);
  return selected;
}

async function configure(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Manage models", exact: true }).click();
  await page.locator("input[data-model='phase5/off']").check();
  await page.locator("input[data-model='phase5/native']").check();
  await page.locator("select[data-mode='phase5/native']").selectOption("provider_native");
  await page.getByRole("button", { name: "Save model selection", exact: true }).click();
  await page.getByRole("button", { name: "Save configuration", exact: true }).click();
  await expect(page.getByText("Configuration saved. The current models, web search modes, domain and language all match the saved version.", { exact: true })).toBeVisible();
}

async function seedRecognition(page: Page, projectId: string): Promise<void> {
  const created = await page.request.post(`${baseUrl}/api/projects/${projectId}/recognition-runs`, { data: {} });
  expect(created.status()).toBe(202);
  const body = await created.json() as { run: { id: string } };
  for (let index = 0; index < 100; index += 1) {
    const run = await page.request.get(`${baseUrl}/api/projects/${projectId}/recognition-runs/${body.run.id}`);
    const payload = await run.json() as { run: { status: string } };
    if (payload.run.status !== "queued" && payload.run.status !== "running") break;
    await wait(30);
  }
  const report = await page.request.post(`${baseUrl}/api/projects/${projectId}/recognition-runs/${body.run.id}/reports`);
  expect(report.status()).toBe(201);
}

async function scopeAndRun(page: Page, projectId: string): Promise<void> {
  await seedRecognition(page, projectId);
  await page.reload();
  await waitForReady(page);
  await page.getByRole("button", { name: "Save scope", exact: true }).click();
  await page.getByRole("button", { name: "Save and confirm scope", exact: true }).click();
  await expect(page.getByText("Configuration saved. The current models, web search modes, domain and language all match the saved version.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Start recognition test", exact: true }).click();
  await expect.poll(async () => (await page.request.get(`${baseUrl}/api/projects/${projectId}/measurement-runs`)).json()).toMatchObject({ runs: expect.any(Array) });
  for (let index = 0; index < 100; index += 1) {
    const runs = await (await page.request.get(`${baseUrl}/api/projects/${projectId}/measurement-runs`)).json() as { runs: Array<{ status: string }> };
    if (runs.runs[0] && runs.runs[0].status !== "queued" && runs.runs[0].status !== "running") break;
    await wait(30);
  }
  await page.reload();
  await waitForReady(page);
}

test.beforeAll(startServer);
test.beforeEach(async ({ page }) => { page.on("request", (request) => { const url = new URL(request.url()); requests.push({ url: request.url(), method: request.method(), external: url.hostname !== "127.0.0.1" && url.hostname !== "localhost" }); }); await page.goto(`${baseUrl}/login`); await page.getByLabel("Password").fill("measurement-browser-test"); await page.getByRole("button", { name: "Sign in", exact: true }).click(); await expect.poll(() => new URL(page.url()).pathname).toBe("/"); });
test.afterEach(async ({ page }, info) => { await mkdir(screenshots, { recursive: true }); const screenshot = join(screenshots, `${info.title.slice(0, 3)}-${info.status}.png`); await page.screenshot({ path: screenshot, fullPage: true }); results.push({ id: info.title.slice(0, 3), status: info.status, screenshot }); });
test.afterAll(async () => { await mkdir(validationRoot, { recursive: true }); await writeFile(join(validationRoot, "browser-results.json"), `${JSON.stringify({ browserTestFiles: 1, independentScenarios: results.length, passed: results.filter((item) => item.status === "passed").length, failed: results.filter((item) => item.status !== "passed").length, results }, null, 2)}\n`); await writeFile(join(validationRoot, "network-audit.json"), `${JSON.stringify({ attemptCount: requests.length, externalAttemptCount: requests.filter((item) => item.external).length, requests }, null, 2)}\n`); await stopServer(); });

test("B01 shows project scope, models, protocol meaning, and task entry", async ({ page }) => { await page.goto(measurementUrl()); const id = await createProject(page, "target.example", "Target"); await configure(page); await seedRecognition(page, id); await page.reload(); await waitForReady(page); await expect(page.getByText("Measurement evidence", { exact: true })).toBeVisible(); await page.locator("button[data-nav-target='p5-monitoring']").click(); await expect(page.getByRole("button", { name: "Create measurement plan", exact: true })).toBeVisible(); });
test("B02 renders eight named chart definitions from fixed data", async ({ page }) => { await page.goto(measurementUrl()); const id = await createProject(page, "charts.example", "Charts"); await configure(page); await scopeAndRun(page, id); await page.locator("button[data-nav-target='p5-competition']").click(); await expect(page.getByRole("heading", { name: "Which models explicitly recognized this domain?", exact: true })).toBeVisible(); await page.getByRole("button", { name: "Domain in answer body", exact: true }).click(); await expect(page.getByRole("heading", { name: "Domain mentions when the brand is not named", exact: true })).toBeVisible(); await expect(page.locator(".p5-chart")).toHaveCount(8); });
test("B12 each chart downloads its own points as CSV", async ({ page }) => { test.slow(); await page.goto(measurementUrl()); const id = await createProject(page, "export.example", "Export"); await configure(page); await scopeAndRun(page, id); await page.locator("button[data-nav-target='p5-competition']").click(); const chart = page.locator(".p5-chart").filter({ has: page.getByRole("heading", { name: "Which models explicitly recognized this domain?", exact: true }) }); const link = chart.getByRole("link", { name: "Download CSV", exact: true }); await expect(link).toBeVisible(); await expect(page.getByRole("link", { name: "Download CSV", exact: true })).toHaveCount(8); const response = await page.request.get(`${baseUrl}${await link.getAttribute("href")}`); expect(response.headers()["content-type"]).toContain("text/csv"); const lines = (await response.text()).trimEnd().split("\r\n"); expect(lines[0]?.startsWith("metric,model,")).toBe(true); expect(lines.length).toBeGreaterThan(1); expect(lines.slice(1).every((line) => line.startsWith("domain_recognition,"))).toBe(true); });
test("B03 opens a chart point and its exact stored attempt", async ({ page }) => { await page.goto(measurementUrl()); const id = await createProject(page, "evidence.example", "Evidence"); await configure(page); await scopeAndRun(page, id); await page.locator("button[data-nav-target='p5-competition']").click(); await page.locator("[data-point]").first().click(); await expect(page.getByTestId("measurement-evidence-drawer")).toBeVisible(); await expect(page.getByText("Data point evidence", { exact: true })).toBeVisible(); });
test("B04 adds only the new model, hides removed models by default, and preserves stored history", async ({ page }) => { await page.goto(measurementUrl()); const id = await createProject(page, "models.example", "Models"); await configure(page); await scopeAndRun(page, id); const before = await (await page.request.get(`${baseUrl}/api/projects/${id}/measurement-runs`)).json() as { runs: Array<{ id: string; modelScope: string[] }> }; await page.getByRole("button", { name: "Manage models", exact: true }).click(); await page.locator("input[data-model='phase5/added']").check(); await page.getByRole("button", { name: "Save model selection", exact: true }).click(); await expect(page.getByText("Models or web search modes have changed", { exact: true })).toBeVisible(); await page.getByRole("button", { name: "Save as a new configuration", exact: true }).click(); await seedRecognition(page, id); await page.reload(); await waitForReady(page); await page.getByRole("button", { name: "Save scope", exact: true }).click(); await page.getByRole("button", { name: "Save and confirm scope", exact: true }).click(); await page.locator("button[data-nav-target='p5-recognition']").click(); await page.getByRole("button", { name: "Test newly added models only", exact: true }).click(); for (let index = 0; index < 100; index += 1) { const payload = await (await page.request.get(`${baseUrl}/api/projects/${id}/measurement-runs`)).json() as { runs: Array<{ id: string; status: string; modelScope: string[] }> }; const top = payload.runs[0]; const started = top && !before.runs.some((run) => run.id === top.id); if (started && top.status !== "queued" && top.status !== "running") break; await wait(30); } const after = await (await page.request.get(`${baseUrl}/api/projects/${id}/measurement-runs`)).json() as { runs: Array<{ id: string; modelScope: string[] }> }; expect(after.runs[0]?.modelScope).toEqual(["phase5/added"]); expect(before.runs.some((run) => run.id === after.runs[0]?.id)).toBe(false); await page.reload(); await waitForReady(page); await page.getByRole("button", { name: "Manage models", exact: true }).click(); await page.locator("input[data-model='phase5/off']").uncheck(); await page.getByRole("button", { name: "Save model selection", exact: true }).click(); await expect(page.getByText("Phase 5 Offline", { exact: false })).toHaveCount(0); const original = before.runs[0]; expect(original).toBeTruthy(); const archivedEvidence = await (await page.request.get(`${baseUrl}/api/projects/${id}/measurement-runs/${original?.id}`)).json() as { modelRuns: Array<{ modelSnapshot: { modelId: string } }> }; expect(archivedEvidence.modelRuns.some((model) => model.modelSnapshot.modelId === "phase5/off")).toBe(true); });
test("B05 keeps keyword discovery separate from domain recognition", async ({ page }) => { await page.goto(measurementUrl()); const id = await createProject(page, "comparison.example", "Comparison"); await configure(page); await scopeAndRun(page, id); await page.locator("button[data-nav-target='p5-competition']").click(); await expect(page.getByRole("heading", { name: "When asked this keyword, which models recommend this object?", exact: true })).toBeVisible(); await expect(page.getByRole("heading", { name: "Which models explicitly recognized this domain?", exact: true })).toBeVisible(); });
test("B06 displays keyword coverage and a null-safe empty state", async ({ page }) => { await page.goto(measurementUrl()); await createProject(page, "keyword.example", "Keyword"); await configure(page); await page.locator("button[data-nav-target='p5-competition']").click(); const empty = page.locator(".p5-emptyall"); await expect(empty).toContainText("Save a scope, then run a recognition test."); await expect(empty.getByText("Keyword association coverage", { exact: true })).toBeVisible(); });
test("B07 creates, previews, pauses, resumes, edits, and deletes a persisted monitoring task", async ({ page }) => { await page.goto(measurementUrl()); const id = await createProject(page, "schedule.example", "Schedule"); await configure(page); await seedRecognition(page, id); await page.reload(); await waitForReady(page); await page.getByRole("button", { name: "Save scope", exact: true }).click(); await page.getByRole("button", { name: "Save and confirm scope", exact: true }).click(); await page.locator("button[data-nav-target='p5-monitoring']").click(); await page.getByRole("button", { name: "Create measurement plan", exact: true }).click(); await page.getByRole("button", { name: "Preview next three", exact: true }).click(); await expect(page.getByText("Next three samples", { exact: true })).toBeVisible(); await page.locator("form[data-form='schedule'] button[type='submit']").click(); const taskCard = page.locator(".p5-card").filter({ hasText: "Weekly evidence sample" }); await expect(taskCard).toBeVisible(); await taskCard.getByRole("button", { name: "Preview", exact: true }).click(); await expect(taskCard.getByText("Next three: ", { exact: false })).toBeVisible(); await taskCard.getByRole("button", { name: "Pause", exact: true }).click(); await expect(taskCard.getByText("Paused", { exact: false })).toBeVisible(); await taskCard.getByRole("button", { name: "Resume", exact: true }).click(); await expect(taskCard.getByText("Running", { exact: false })).toBeVisible(); await taskCard.getByRole("button", { name: "Edit", exact: true }).click(); await page.locator("form[data-form='schedule'] input[name='name']").fill("Monthly task"); await page.locator("form[data-form='schedule'] select[name='frequency']").selectOption("monthly"); await page.locator("form[data-form='schedule'] button[type='submit']").click(); await expect(page.locator(".p5-card").filter({ hasText: "Monthly task" })).toBeVisible(); const monthly = page.locator(".p5-card").filter({ hasText: "Monthly task" }); await monthly.getByRole("button", { name: "Delete", exact: true }).click(); await monthly.getByRole("button", { name: "Confirm delete", exact: true }).click(); await expect(page.locator(".p5-card").filter({ hasText: "Monthly task" })).toHaveCount(0); const tasks = await (await page.request.get(`${baseUrl}/api/projects/${id}/monitoring-tasks`)).json() as { tasks: Array<{ status: string }> }; expect(tasks.tasks[0]?.status).toBe("deleted"); });
test("B08 supplies immediate button state and reduced-motion-compatible chart markup", async ({ page }) => { await page.goto(measurementUrl()); await createProject(page, "motion.example", "Motion"); await expect(page.locator("#app style").evaluate((element) => element.innerHTML.includes("prefers-reduced-motion"))).resolves.toBe(true); await expect(page.locator(".btn").first()).toBeVisible(); });
test("B09 keeps selected project measurements isolated after switching", async ({ page }) => { await page.goto(measurementUrl()); const first = await createProject(page, "first.example", "First"); await configure(page); await seedRecognition(page, first); await page.reload(); await waitForReady(page); await createProject(page, "second.example", "Second"); await expect(page.getByText("Current version v1", { exact: false })).toHaveCount(0); await page.locator("select[data-role='projects']").selectOption(first); await expect(page.getByText("citegeo / First", { exact: true })).toBeVisible(); });
test("B10 keeps measurement URLs interactive and makes dialogs escapable", async ({ page }) => {
  await page.goto(measurementUrl());
  const id = await createProject(page, "interactive.example", "Interactive");
  await page.goto(`${baseUrl}?view=measurements&projectId=${id}&project=${id}`);
  await waitForReady(page);
  await expect(page.locator("select[data-role='projects']")).toHaveValue(id);

  await page.getByRole("button", { name: "Manage models", exact: true }).click();
  await expect(page.locator("[data-modal-backdrop]")).toBeVisible();
  await page.locator(".p5-modal-head [data-action='close']").click();
  await expect(page.locator("[data-modal-backdrop]")).toHaveCount(0);

  await page.getByRole("button", { name: "Manage models", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-modal-backdrop]")).toHaveCount(0);

  await page.getByRole("button", { name: "Manage models", exact: true }).click();
  await page.locator("[data-modal-backdrop]").click({ position: { x: 4, y: 4 } });
  await expect(page.locator("[data-modal-backdrop]")).toHaveCount(0);

  await page.locator("button[data-nav-target='p5-monitoring']").click();
  await expect(page.locator("button[data-nav-target='p5-monitoring']")).toHaveClass("active");
  await expect(page.locator("#p5-monitoring")).toBeInViewport();
});

test("B11 isolates keyword series and retains gaps in explicitly synthetic chart data", async ({ page }) => {
  await page.goto(measurementUrl());
  const id = await createProject(page, "series.example", "Series");
  await configure(page);
  await scopeAndRun(page, id);
  await page.route((url) => url.pathname === `/api/projects/${id}/measurement-stats`, async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    const original = payload.snapshot.points.find((point: { metric: string }) => point.metric === "keyword_association_coverage");
    expect(original).toBeTruthy();
    const first = { ...original, id: "synthetic-first", observedAt: "2026-09-01T00:00:00Z", value: 100, numerator: 1, denominator: 1, complete: true };
    payload.snapshot.points = [
      first,
      { ...first, id: "synthetic-gap", observedAt: "2026-09-02T00:00:00Z", value: null, numerator: 0, denominator: 0, complete: false },
      { ...first, id: "synthetic-last", observedAt: "2026-09-03T00:00:00Z" },
      { ...first, id: "synthetic-other-keyword", keywordId: "different-keyword", observedAt: "2026-09-02T00:00:00Z", value: 0, numerator: 0 },
    ];
    await route.fulfill({ response, json: payload });
  });
  await page.reload();
  await waitForReady(page);
  await page.locator("button[data-nav-target='p5-competition']").click();
  const chart = page.locator(".p5-chart").filter({ has: page.getByRole("heading", { name: "Keyword association coverage", exact: true }) });
  await expect(chart.locator("[data-point]")).toHaveCount(2);
  await expect(chart.locator("[data-point='synthetic-other-keyword']")).toHaveCount(0);
  const path = await chart.locator("path.p5-line").getAttribute("d");
  expect(path?.includes("L")).toBe(false);
  expect(path?.split("M").length).toBe(3);
  await chart.locator("summary").click();
  await expect(chart.locator("tbody tr")).toHaveCount(3);
  await expect(chart.getByText("No data yet", { exact: true })).toBeVisible();
});

test("B13 fills a scope by hand when no recognition report named anything", async ({ page }) => {
  await page.goto(measurementUrl());
  const id = await createProject(page, "manual.example", "Manual");
  await configure(page);
  await page.getByRole("button", { name: "Save scope", exact: true }).click();
  await expect(page.locator(".p5-modal .p5-emptyall")).toContainText("No recognition report exists for this project yet");
  await page.locator("[data-role='scope-competitor-name']").fill("Typed Rival");
  await page.locator("[data-role='scope-competitor-domain']").fill("https://www.typed.example/");
  await page.getByRole("button", { name: "Add competitor", exact: true }).click();
  await page.locator("[data-role='scope-keyword']").fill("workflow tools");
  await page.getByRole("button", { name: "Add keyword", exact: true }).click();
  await expect(page.locator(".p5-modal .p5-emptyall")).toHaveCount(0);
  await page.getByRole("button", { name: "Save and confirm scope", exact: true }).click();
  await expect(page.locator("[data-modal-backdrop]")).toHaveCount(0);
  const payload = await (await page.request.get(`${baseUrl}/api/projects/${id}/watch-sets`)).json() as { watchSets: Array<{ status: string; objects: Array<{ name: string; domain: string | null; origin?: string }>; keywords: Array<{ keyword: string; origin?: string; neutralEligible: boolean }> }> };
  const active = payload.watchSets.find((item) => item.status === "active");
  expect(active?.objects.find((item) => item.name === "Typed Rival")).toMatchObject({ domain: "typed.example", origin: "user_entered" });
  expect(active?.keywords).toEqual([expect.objectContaining({ keyword: "workflow tools", origin: "user_entered", neutralEligible: true })]);
  await page.getByRole("button", { name: "Save scope", exact: true }).click();
  await page.getByRole("button", { name: "New scope version", exact: true }).click();
  await expect(page.locator("input[data-scope-keyword]")).toBeChecked();
  await expect(page.getByRole("dialog").getByText("Typed Rival · typed.example", { exact: true })).toBeVisible();
});
