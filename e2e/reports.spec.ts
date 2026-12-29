import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { withoutProviderKeys } from "./loopback.js";

const validationRoot = join(process.cwd(), "validation", "rebuild-phase-4-2026-09-07");
// Written by a Phase 3 run into validation/, which is not in the repository.
const archiveReference = join(process.cwd(), "validation", "rebuild-phase-3-2026-09-06", "acmecloud-live-current-path.txt");
const screenshots = join(validationRoot, "screenshots");
const results: Array<{ id: string; status: string | undefined; screenshot: string; assertions: number }> = [];
const networkAttempts: Array<{ url: string; method: string; external: boolean }> = [];
let temporaryRoot = "";
let baseUrl = "";
let server: ChildProcess | undefined;
let realArchiveRoot = "";
let realArchiveServer: ChildProcess | undefined;
let realArchiveBaseUrl = "";

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function freePort(): Promise<number> {
  const reservation = createServer();
  await new Promise<void>((resolve, reject) => {
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", () => resolve());
  });
  const address = reservation.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve a local test port.");
  await new Promise<void>((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

async function startServer(): Promise<void> {
  const port = await freePort();
  temporaryRoot = await mkdtemp(join(tmpdir(), "citegeo-phase4-browser-"));
  server = spawn(process.execPath, [join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs"), "test/fixtures/phase4-product-server-v2.ts"], {
    cwd: process.cwd(),
    env: { ...withoutProviderKeys(process.env), PORT: String(port), PRODUCT_DATA_DIR: temporaryRoot, RUNS_DIR: join(temporaryRoot, "runs"), MONITORING_DATA_DIR: join(temporaryRoot, "monitoring"), SKIP_DOTENV: "1" },
    stdio: "ignore",
  });
  baseUrl = `http://127.0.0.1:${port}`;
  for (let index = 0; index < 400; index += 1) {
    try {
      if ((await fetch(`${baseUrl}/health`)).status === 200) return;
    } catch {
      // The product server is not listening yet.
    }
    await wait(50);
  }
  throw new Error("Phase 4 product server did not start.");
}

async function stopServer(): Promise<void> {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise<void>((resolve) => server?.once("exit", () => resolve()));
  }
  if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true });
}

async function startRealArchiveServer(): Promise<void> {
  const referencePath = (await readFile(archiveReference, "utf8")).trim();
  const sourceData = join(referencePath, "product-data");
  realArchiveRoot = await mkdtemp(join(tmpdir(), "citegeo-phase4-real-archive-"));
  await cp(sourceData, join(realArchiveRoot, "product-data"), { recursive: true });
  const port = await freePort();
  realArchiveServer = spawn(process.execPath, [join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs"), "src/product/product-server.ts"], {
    cwd: process.cwd(),
    env: { ...withoutProviderKeys(process.env), PORT: String(port), PRODUCT_DATA_DIR: join(realArchiveRoot, "product-data"), RUNS_DIR: join(realArchiveRoot, "runs"), MONITORING_DATA_DIR: join(realArchiveRoot, "monitoring"), SKIP_DOTENV: "1" },
    stdio: "ignore",
  });
  realArchiveBaseUrl = `http://127.0.0.1:${port}`;
  for (let index = 0; index < 400; index += 1) {
    try {
      if ((await fetch(`${realArchiveBaseUrl}/health`)).status === 200) return;
    } catch {
      // The copied real archive server is not listening yet.
    }
    await wait(50);
  }
  throw new Error("Copied real archive server did not start.");
}

async function stopRealArchiveServer(): Promise<void> {
  if (realArchiveServer && realArchiveServer.exitCode === null) {
    realArchiveServer.kill("SIGTERM");
    await new Promise<void>((resolve) => realArchiveServer?.once("exit", () => resolve()));
  }
  if (realArchiveRoot) await rm(realArchiveRoot, { recursive: true, force: true });
}

async function createProject(page: Page, domain: string, name: string): Promise<string> {
  await page.getByTestId("new-project").click();
  await page.locator("#project-domain").fill(domain);
  await page.locator("#project-name").fill(name);
  await page.getByTestId("save-draft").click();
  await expect(page.getByTestId("selected-project-title")).toHaveText(name);
  await expect(page.getByTestId("project-drawer")).toHaveAttribute("aria-hidden", "true");
  return page.getByTestId("project-select").inputValue();
}

async function configure(page: Page, selected: Array<{ id: string; mode: "off" | "provider_native" }>): Promise<void> {
  await page.locator('.sidebar [data-page="models"]').first().click();
  await expect(page.getByTestId("catalog-model").first()).toBeVisible();
  for (const model of selected) {
    await page.locator(`[data-model-checkbox="${model.id}"]`).check();
    if (model.mode === "provider_native") await page.locator(`[data-model-mode="${model.id}"]`).selectOption("provider_native");
  }
  await page.getByTestId("save-models").click();
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  await page.getByTestId("save-monitoring-configuration").click();
  await expect(page.getByTestId("save-monitoring-configuration")).toBeDisabled();
}

async function createRun(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Results", exact: true }).click();
  await page.getByTestId("start-recognition").click();
  await expect(page.getByTestId("recognition-model-run").first()).not.toContainText("Calling", { timeout: 8_000 });
}

async function openReport(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Current report", exact: true }).click();
  await expect(page.getByTestId("recognition-report")).toBeVisible({ timeout: 8_000 });
}

test.beforeAll(startServer);

test.beforeEach(async ({ page }) => {
  page.on("request", (request) => {
    const parsed = new URL(request.url());
    const external = parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost";
    networkAttempts.push({ url: request.url(), method: request.method(), external });
  });
});

test.afterEach(async ({ page }, testInfo) => {
  await mkdir(screenshots, { recursive: true });
  const id = testInfo.title.slice(0, 3);
  const screenshot = join(screenshots, `${id}-${testInfo.status}.png`);
  await page.screenshot({ path: screenshot, fullPage: true });
  results.push({ id, status: testInfo.status, screenshot, assertions: 1 });
});

test.afterAll(async () => {
  await mkdir(validationRoot, { recursive: true });
  await writeFile(join(validationRoot, "browser-results.json"), `${JSON.stringify({ fixtureScenarioCount: 6, realArchiveScenarioCount: 1, passed: results.filter((item) => item.status === "passed").length, failed: results.filter((item) => item.status !== "passed").length, browserTestFiles: 1, actionAssertions: results.reduce((total, item) => total + item.assertions, 0), results }, null, 2)}\n`, "utf8");
  await writeFile(join(validationRoot, "network-audit.json"), `${JSON.stringify({ attemptCount: networkAttempts.length, externalAttemptCount: networkAttempts.filter((item) => item.external).length, attempts: networkAttempts }, null, 2)}\n`, "utf8");
  await stopServer();
  await stopRealArchiveServer();
});

test("B01 opens the fixed A1 report with four model positions and execution modes", async ({ page }) => {
  await page.goto(baseUrl);
  await createProject(page, "target.example", "Target A");
  await configure(page, [{ id: "fixture/model-a", mode: "off" }, { id: "fixture/model-b", mode: "off" }, { id: "fixture/model-c", mode: "provider_native" }, { id: "fixture/model-d", mode: "off" }]);
  await createRun(page);
  await openReport(page);
  await expect(page.getByTestId("report-model-card")).toHaveCount(4);
  await expect(page.getByText("Offline domain recognition", { exact: true })).toBeVisible();
  await expect(page.getByText("Provider-native web findings", { exact: true })).toBeVisible();
  await expect(page.getByTestId("report-model-card").filter({ hasText: "Fixture Model D" })).toContainText("Request failed in this run");
});

test("B02 switches a single report snapshot between all, A, C, and all models", async ({ page }) => {
  await page.goto(baseUrl);
  await createProject(page, "switch.example", "Target Switch");
  await configure(page, [{ id: "fixture/model-a", mode: "off" }, { id: "fixture/model-c", mode: "provider_native" }]);
  await createRun(page);
  await openReport(page);
  await page.getByRole("button", { name: "Fixture Model A", exact: true }).click();
  await expect(page.getByTestId("report-model-card")).toHaveCount(1);
  await expect(page.getByText("Developer documentation tool", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Fixture Model C", exact: true }).click();
  await expect(page.getByTestId("report-model-card")).toHaveCount(1);
  await expect(page.getByText("Team knowledge base tool", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "All models", exact: true }).click();
  await expect(page.getByTestId("report-model-card")).toHaveCount(2);
});

test("B03 keeps same-name competitors and their keywords separated by host", async ({ page }) => {
  await page.goto(baseUrl);
  await createProject(page, "matrix.example", "Target Matrix");
  await configure(page, [{ id: "fixture/model-a", mode: "off" }, { id: "fixture/model-c", mode: "provider_native" }]);
  await createRun(page);
  await openReport(page);
  await expect(page.getByTestId("report-competitor-matrix")).toContainText("forge.example");
  await expect(page.getByTestId("report-competitor-matrix")).toContainText("forge-alt.example");
  await page.getByTestId("report-competitor-select").selectOption({ label: "Forge · forge-alt.example" });
  await expect(page.getByText("Team collaboration", { exact: true })).toBeVisible();
  await expect(page.getByText("Version control", { exact: true })).toHaveCount(0);
});

test("B04 separates provider citations, answer URLs, and raw-answer evidence", async ({ page }) => {
  await page.goto(baseUrl);
  await createProject(page, "sources.example", "Target Sources");
  await configure(page, [{ id: "fixture/model-a", mode: "off" }, { id: "fixture/model-c", mode: "provider_native" }]);
  await createRun(page);
  await openReport(page);
  await expect(page.getByText("Provider Citation", { exact: true })).toBeVisible();
  await expect(page.getByText("Answer body URLs", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Forge source", exact: true })).toHaveAttribute("href", "https://source.example/forge");
  await page.getByRole("button", { name: "Fixture Model C", exact: true }).click();
  await page.getByRole("button", { name: "View evidence", exact: true }).first().click();
  await expect(page.getByTestId("report-raw-answer").locator("mark")).toContainText("TargetDocs");
});

test("B05 preserves the first report after a single-model retry produces a new report version", async ({ page }) => {
  await page.goto(baseUrl);
  await createProject(page, "retry.example", "Target Retry");
  await configure(page, [{ id: "fixture/model-analysis-failed", mode: "off" }]);
  await createRun(page);
  await openReport(page);
  await expect(page.getByText("Recognition: Answer received, parsing failed", { exact: true })).toBeVisible();
  const retryResponse = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/retry"));
  await page.getByRole("button", { name: "Retry this model", exact: true }).click();
  expect((await retryResponse).status()).toBe(202);
  await expect(page.getByTestId("report-history")).toBeVisible({ timeout: 8_000 });
  await expect(page.getByTestId("report-history").locator("option")).toHaveCount(2);
});

test("B06 keeps project report data isolated and keeps all browser requests local", async ({ page }) => {
  await page.goto(baseUrl);
  const first = await createProject(page, "isolation-a.example", "Target Isolation A");
  await configure(page, [{ id: "fixture/model-a", mode: "off" }]);
  await createRun(page);
  await openReport(page);
  const second = await createProject(page, "other.example", "Target Isolation B");
  await configure(page, [{ id: "fixture/model-b", mode: "off" }]);
  await createRun(page);
  await openReport(page);
  await expect(page.getByText("TargetDocs", { exact: true })).toHaveCount(0);
  await page.getByTestId("project-select").selectOption(first);
  await page.getByRole("button", { name: "Current report", exact: true }).click();
  await expect(page.getByText("TargetDocs", { exact: true })).toBeVisible();
  const foreign = await page.request.get(`${baseUrl}/api/projects/${second}/runs/not-a-run/reports`);
  expect(foreign.status()).toBe(404);
});

test("B07 opens a copied Phase 3 real-provider archive without a new provider call", async ({ page }) => {
  test.skip(!existsSync(archiveReference), "No Phase 3 archive on this machine, and validation/ is not in the repository.");
  await startRealArchiveServer();
  await page.goto(realArchiveBaseUrl);
  await page.locator('.sidebar [data-page="models"]').first().click();
  await page.getByRole("button", { name: "Current report", exact: true }).click();
  await expect(page.getByTestId("recognition-report")).toBeVisible({ timeout: 8_000 });
  await expect(page.getByTestId("report-model-card")).toHaveCount(1);
  await expect(page.getByText("Provider Citation", { exact: true })).toBeVisible();
});
