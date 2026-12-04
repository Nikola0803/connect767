import { fileURLToPath } from "node:url";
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

const server = await preview({ build: { outDir }, preview: { host: "127.0.0.1", port, strictPort: true } });
server.printUrls();
