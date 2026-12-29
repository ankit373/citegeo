import { defineConfig } from "@playwright/test";

// CHROME_PATH picks a local Chrome; unset, Playwright uses its own Chromium.
export function browserSuite(name: string) {
  const root = `validation/browser/${name}`;
  const executablePath = process.env.CHROME_PATH;
  return defineConfig({
    testDir: "./e2e",
    testMatch: `${name}.spec.ts`,
    outputDir: `${root}/results`,
    reporter: [["list"], ["html", { outputFolder: `${root}/report`, open: "never" }]],
    workers: 1,
    use: {
      browserName: "chromium",
      ...(executablePath ? { launchOptions: { executablePath } } : {}),
      trace: "on",
      screenshot: "off",
      video: "off",
    },
  });
}
