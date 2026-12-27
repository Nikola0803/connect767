import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shopProductHandler } from "../shared/shopProductPage.js";

const templates = JSON.parse(readFileSync(join(process.cwd(), "src/generated/shop-products.json"), "utf8"));
export default shopProductHandler(templates);
