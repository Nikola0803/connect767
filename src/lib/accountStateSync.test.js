import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("account state CMS bridge", () => {
  it("registers the authenticated state route and boots it from the plugin manifest", () => {
    const moduleSource = readFileSync(
      join(projectRoot, "connect767-cms/includes/class-rest-account-state.php"),
      "utf8",
    );
    const entrySource = readFileSync(join(projectRoot, "connect767-cms/connect767-cms.php"), "utf8");
    const pluginSource = readFileSync(join(projectRoot, "connect767-cms/includes/plugin-bootstrap.php"), "utf8");

    expect(moduleSource).toContain("/account/state");
    expect(moduleSource).toContain("C767_REST_Auth::user_from_request");
    expect(moduleSource).toContain("clean_saved");
    expect(moduleSource).toContain("clean_cart");
    expect(entrySource).toContain("includes/plugin-bootstrap.php");
    expect(pluginSource).toContain("class-rest-account-state.php");
    expect(pluginSource).toContain("C767_REST_Account_State::init()");
  });
});
