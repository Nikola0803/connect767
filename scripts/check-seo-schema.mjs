import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shopDirectory = path.join(root, "dist", "shop");
const entries = await fs.readdir(shopDirectory, { withFileTypes: true });
let checked = 0;

for (const entry of entries) {
  if (!entry.isDirectory()) continue;
  const file = path.join(shopDirectory, entry.name, "index.html");
  let html;
  try {
    html = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") continue;
    throw error;
  }
  const match = html.match(/<script id="connect767-route-schema" type="application\/ld\+json">(.*?)<\/script>/s);
  if (!match) throw new Error(`Missing structured data in ${file}`);
  const schema = JSON.parse(match[1]);
  const product = schema["@graph"]?.find((node) => node["@type"] === "Product");
  if (!product) continue;
  const missing = [
    !product.name && "name",
    !product.image?.length && "image",
    !product.sku && "sku",
    !product.offers?.url && "offers.url",
    !product.offers?.price && "offers.price",
    product.offers?.priceCurrency !== "USD" && "offers.priceCurrency",
    !product.offers?.availability && "offers.availability",
  ].filter(Boolean);
  if (missing.length) throw new Error(`Invalid Product schema in ${file}: missing ${missing.join(", ")}`);
  checked += 1;
}

if (!checked) throw new Error("No generated Product schema pages were found to validate.");
console.log(`Validated structured Product data for ${checked} generated shop pages.`);
