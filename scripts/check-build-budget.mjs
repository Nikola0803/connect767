import { promises as fs } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const limits = {
  javascriptGzip: 350 * 1024,
  javascriptAdvisoryGzip: 200 * 1024,
  initialJavaScriptGzip: 160 * 1024,
  totalJavascriptGzip: 700 * 1024,
  cssGzip: 60 * 1024,
  totalCssGzip: 80 * 1024,
  image: 3.5 * 1024 * 1024,
  totalBuild: 45 * 1024 * 1024,
};

const kibibytes = (bytes) => `${(bytes / 1024).toFixed(2)} KiB`;

async function walk(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const output = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await walk(fullPath));
    else output.push(fullPath);
  }
  return output;
}

const files = await walk(dist);
const homepage = await fs.readFile(path.join(dist, "index.html"), "utf8");
const initialJs = new Set(
  Array.from(homepage.matchAll(/<(?:script\b|link\b(?=[^>]*\brel="modulepreload"))[^>]*>/gi), ([tag]) =>
    tag.match(/\b(?:src|href)="\/?(assets\/[^"]+\.js)"/i)?.[1],
  ).filter(Boolean),
);
const errors = [];
const advisories = [];
let totalBytes = 0;
let totalJavascriptGzip = 0;
let initialJavaScriptGzip = 0;
let totalCssGzip = 0;
for (const file of files) {
  const extension = path.extname(file).toLowerCase();
  const contents = await fs.readFile(file);
  const relative = path.relative(dist, file).replaceAll("\\", "/");
  totalBytes += contents.length;
  if (extension === ".js") {
    const gzipBytes = gzipSync(contents).length;
    totalJavascriptGzip += gzipBytes;
    if (initialJs.has(relative)) initialJavaScriptGzip += gzipBytes;
    if (gzipBytes > limits.javascriptGzip) {
      errors.push(`${relative}: JavaScript exceeds 350 KB gzip`);
    } else if (gzipBytes > limits.javascriptAdvisoryGzip) {
      advisories.push(`${relative}: JavaScript exceeds the 200 KB review threshold`);
    }
  }
  if (extension === ".css") {
    const gzipBytes = gzipSync(contents).length;
    totalCssGzip += gzipBytes;
    if (gzipBytes > limits.cssGzip) errors.push(`${relative}: CSS exceeds 60 KB gzip`);
  }
  if ([".png", ".jpg", ".jpeg", ".webp", ".avif"].includes(extension) && contents.length > limits.image) {
    errors.push(`${relative}: image exceeds 3.5 MB`);
  }
}

if (!initialJs.size || !initialJavaScriptGzip) {
  errors.push("homepage: initial JavaScript assets could not be measured");
} else if (initialJavaScriptGzip > limits.initialJavaScriptGzip) {
  errors.push(`homepage: ${Math.round(initialJavaScriptGzip / 1024)} KB initial JavaScript gzip exceeds 160 KB`);
}
if (totalJavascriptGzip > limits.totalJavascriptGzip) {
  errors.push(`all JavaScript: ${totalJavascriptGzip} bytes gzip exceeds the ${limits.totalJavascriptGzip}-byte limit by ${totalJavascriptGzip - limits.totalJavascriptGzip} bytes`);
}
if (totalCssGzip > limits.totalCssGzip) {
  errors.push(`all CSS: ${Math.round(totalCssGzip / 1024)} KB gzip exceeds 80 KB`);
}
if (totalBytes > limits.totalBuild) {
  errors.push(`complete build: ${(totalBytes / 1024 / 1024).toFixed(1)} MB exceeds 45 MB`);
}

console.log(
  `Performance budget totals: ${kibibytes(totalJavascriptGzip)} JS gzip, ` +
  `${kibibytes(initialJavaScriptGzip)} initial JS gzip, ` +
  `${kibibytes(totalCssGzip)} CSS gzip, ${(totalBytes / 1024 / 1024).toFixed(1)} MiB build.`
);
if (advisories.length) console.warn("\nPerformance budget advisories:\n- " + advisories.join("\n- "));
if (errors.length) {
  console.error("\nPerformance budget failures:\n- " + errors.join("\n- "));
  if (process.env.CI_BUDGET_STRICT === "1") process.exitCode = 1;
} else {
  console.log("Performance budgets passed.");
}
