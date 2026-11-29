import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("production analytics resources", () => {
  it("does not request the unavailable Vercel Insights script", () => {
    const entry = fs.readFileSync(path.resolve("src/main.jsx"), "utf8");

    expect(entry).not.toContain("/_vercel/insights/script.js");
  });
});
