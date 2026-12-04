import { defineConfig, devices } from "@playwright/test";

const fixtureUrl = process.env.C767_FIXTURE_URL || "http://127.0.0.1:5191";
const mockCmsUrl = process.env.C767_MOCK_CMS_URL || "http://127.0.0.1:5192";

for (const url of [fixtureUrl, mockCmsUrl]) {
  if (new URL(url).hostname !== "127.0.0.1") {
    throw new Error("Mobile tests must use isolated loopback servers.");
  }
}

const start = (url, mode) => ({
  command: `node scripts/serve-browser-tests.mjs ${new URL(url).port} ${mode}`,
  url,
  reuseExistingServer: false,
});

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: /\.pw\.js$/,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  outputDir: process.env.C767_TEST_OUTPUT_DIR || "test-results",
  reporter: process.env.C767_TEST_JSON
    ? [["list"], ["json", { outputFile: process.env.C767_TEST_JSON }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: fixtureUrl,
    locale: "en-US",
    serviceWorkers: "block",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "android-chromium",
      use: { ...devices["Pixel 7"], ...(process.env.C767_CHROMIUM_CHANNEL && { channel: process.env.C767_CHROMIUM_CHANNEL }) },
    },
    { name: "iphone-webkit", use: { ...devices["iPhone 13 Mini"] } },
    { name: "ipad-webkit", use: { ...devices["iPad Mini"] } },
    { name: "firefox-responsive", use: { ...devices["Desktop Firefox"], viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, ...(process.env.C767_CHROMIUM_CHANNEL && { channel: process.env.C767_CHROMIUM_CHANNEL }) } },
  ],
  webServer: [
    ...(process.env.C767_FIXTURE_URL ? [] : [start(fixtureUrl, "fixture")]),
    ...(process.env.C767_MOCK_CMS_URL ? [] : [start(mockCmsUrl, "mock-cms")]),
  ],
});
