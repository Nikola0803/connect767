import { performance } from "node:perf_hooks";
import http from "node:http";
import https from "node:https";

const baseUrl = new URL(process.env.AUDIT_BASE_URL || "https://connect767.com");
const samples = Math.max(3, Number(process.env.AUDIT_SAMPLES || 5));
const allowInsecureTls = process.env.AUDIT_ALLOW_INSECURE_TLS === "1";
const targets = [
  ["Home", "/"],
  ["Directory", "/directory"],
  ["Shop", "/shop"],
  ["Uniform Studio", "/uniforms?sport=soccer"],
  ["Listings API", "https://admin.connect767.com/wp-json/wp/v2/listing?per_page=100&page=1&_embed=1&status=publish"],
  ["Community API", "https://admin.connect767.com/wp-json/connect767/v1/community/posts?per_page=20&page=1"],
  ["Products API", "https://admin.connect767.com/wp-json/connect767/v1/shop/products"],
];

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

function request(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const outgoing = transport.get(url, {
      headers: { accept: "application/json,text/html;q=0.9,*/*;q=0.8" },
      rejectUnauthorized: !allowInsecureTls,
      timeout: 30_000,
    }, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location && redirects < 3) {
        response.resume();
        resolve(request(new URL(response.headers.location, url), redirects + 1));
        return;
      }
      let bytes = 0;
      response.on("data", (chunk) => { bytes += chunk.length; });
      response.on("end", () => resolve({ status: response.statusCode, bytes }));
    });
    outgoing.on("timeout", () => outgoing.destroy(new Error("Request timed out after 30 seconds")));
    outgoing.on("error", reject);
  });
}

async function measure(label, path) {
  const url = new URL(path, baseUrl);
  const runs = [];
  for (let index = 0; index < samples + 1; index += 1) {
    const started = performance.now();
    const response = await request(url);
    const elapsed = performance.now() - started;
    if (index > 0) runs.push({ elapsed, bytes: response.bytes, status: response.status });
  }
  return {
    label,
    url: url.toString(),
    status: runs[0]?.status,
    medianMs: Math.round(median(runs.map((run) => run.elapsed))),
    medianBytes: median(runs.map((run) => run.bytes)),
  };
}

const results = [];
if (allowInsecureTls) console.warn("TLS verification is disabled for this diagnostic run only.");
for (const [label, path] of targets) {
  try {
    results.push(await measure(label, path));
  } catch (error) {
    results.push({ label, url: new URL(path, baseUrl).toString(), error: error.message });
  }
}

console.table(results);
console.log(JSON.stringify({ measuredAt: new Date().toISOString(), samples, results }, null, 2));
