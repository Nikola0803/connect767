import { test as base, expect } from "@playwright/test";
import { mkdir, stat } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const mockCmsUrl = process.env.C767_MOCK_CMS_URL || "http://127.0.0.1:5192";
export const auditWidths = [320, 360, 375, 390, 393, 412, 414, 430, 480, 540, 600, 690, 768, 820, 915, 1024, 1280, 1440];
const transparentImage = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
const staticFixtureRoot = process.env.C767_FIXTURE_STATIC_DIR ? resolve(process.env.C767_FIXTURE_STATIC_DIR) : null;
const staticMockRoot = process.env.C767_MOCK_CMS_STATIC_DIR ? resolve(process.env.C767_MOCK_CMS_STATIC_DIR) : null;

export const test = base.extend({
  context: async ({ context }, run) => {
    await context.route("**/*", isolatedRoute);
    await run(context);
  },
  page: async ({ page }, run) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await run(page);
    expect(errors, "uncaught page errors").toEqual([]);
  },
});

export async function isolatedRoute(route) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.hostname === "127.0.0.1" && !url.pathname.startsWith("/wp-json/") && ["GET", "HEAD"].includes(request.method())) {
    const root = url.origin === mockCmsUrl ? staticMockRoot :
      url.origin === process.env.C767_FIXTURE_URL ? staticFixtureRoot : null;
    if (root) {
      const file = resolve(root, extname(url.pathname) ? `.${url.pathname}` : "index.html");
      const path = relative(root, file);
      if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) return route.abort("blockedbyclient");
      const fileStat = await stat(file).catch(() => null);
      return fileStat?.isFile() ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    }
    return route.continue();
  }
  if (request.resourceType() === "image") {
    return route.fulfill({ contentType: "image/svg+xml", body: transparentImage });
  }
  return route.abort("blockedbyclient");
}

export { expect };

export async function mockCms(page, routes) {
  await page.route(`${mockCmsUrl}/wp-json/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const mock = routes[`${request.method()} ${url.pathname.slice("/wp-json".length)}`];
    if (mock === undefined) return route.fulfill({ status: 404, json: { message: "No browser test fixture for this endpoint." } });
    const payload = typeof mock === "function" ? await mock(request, url) : mock;
    return route.fulfill({ json: payload });
  });
}

export async function openRoute(page, path, content) {
  await page.goto(path, { waitUntil: "commit", timeout: 15000 });
  const main = page.locator("main").first();
  await expect(main).toBeVisible();
  if (content) {
    const rendered = main.getByRole("heading", { name: content }).or(main.getByText(content)).filter({ visible: true });
    await expect(rendered.first()).toBeVisible();
  }
  await expect(main.getByText("Loading…", { exact: true })).toHaveCount(0);
  await expect(main).not.toContainText(/Something went wrong|This page ran into a problem/i);
  return main;
}

export async function expectReflow(page, surface) {
  await expect.poll(async () => page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    return Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - viewport;
  }), { message: surface + " fits the CSS viewport" }).toBeLessThanOrEqual(1);
}

export async function capture(page, testInfo, name) {
  const directory = process.env.C767_EVIDENCE_DIR;
  if (!directory) return;
  const projectDirectory = join(directory, testInfo.project.name);
  await mkdir(projectDirectory, { recursive: true });
  await page.screenshot({ path: join(projectDirectory, name + ".png"), animations: "disabled" });
}
