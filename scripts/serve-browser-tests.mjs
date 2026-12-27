import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { shopProductHandler } from "../shared/shopProductPage.js";
import { build, preview } from "vite";

const [, , portArgument, mode] = process.argv;
const port = Number(portArgument);
if (!Number.isInteger(port) || port < 1024 || port > 65535 || !["fixture", "mock-cms"].includes(mode)) {
  throw new Error("Usage: node scripts/serve-browser-tests.mjs PORT fixture|mock-cms");
}

process.env.VITE_WP_BASE_URL = mode === "mock-cms" ? `http://127.0.0.1:${port}` : "";
// The fixture routes live behind Vite's DEV flag. Bundle them so browser checks
// do not depend on development optimization/HMR timers during navigation.
process.env.NODE_ENV = mode === "fixture" ? "development" : "production";
const outDir = fileURLToPath(new URL(`../node_modules/.connect767-browser-${mode}`, import.meta.url));
await build({ logLevel: "error", build: { outDir, emptyOutDir: true } });

const plugins = [];
if (mode === "mock-cms") {
  execFileSync(process.execPath, ["scripts/generate-seo-pages.mjs", "--browser-fixture"]);
  const templates = JSON.parse(await readFile(outDir + "/shop-products.json", "utf8"));
  const { products } = JSON.parse(await readFile("scripts/fixtures/seo-build-content.json", "utf8"));
  plugins.push({
    name: "shop-product-fixture",
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const slug = new URL(req.url, "http://localhost").pathname.split("/shop/")[1];
        if (!Object.hasOwn(templates, slug)) return next();
        return shopProductHandler(templates, {
          request: async (url) => {
            if (req.headers["x-test-review-outage"]) return new Response(null, { status: 503 });
            const product = products.find(item => url.endsWith(`/${item.id}/reviews?page=1`));
            return Response.json(product?.review_data ?? { ratingCount: 0, averageRating: 0, reviews: [] });
          },
        })(req, res);
      });
    },
  });
}
const server = await preview({ plugins, build: { outDir }, preview: { host: "127.0.0.1", port, strictPort: true } });
server.printUrls();
