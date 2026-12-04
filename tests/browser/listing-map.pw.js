import { readFileSync } from "node:fs";
import { expect, mockCmsUrl, test } from "./fixtures";

const { headers } = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
const policy = headers.find(({ source }) => source === "/(.*)").headers
  .find(({ key }) => key.toLowerCase() === "content-security-policy").value;

test("the deployed policy permits listing map frames", async ({ page }) => {
  const profile = mockCmsUrl + "/listings/map-policy-fixture";
  const search = "https://www.google.com/maps?q=Houston%2C%20TX%20USA&output=embed";
  const embed = "https://www.google.com/maps/embed?pb=listing-map-fixture";

  await page.route("https://www.google.com/maps**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Listing location map</h1>" }));
  await page.route(profile, (route) => route.fulfill({
    contentType: "text/html",
    headers: { "Content-Security-Policy": policy },
    body: `<iframe title="Location search" src="${search}"></iframe>
      <iframe title="Saved map embed" src="${embed}"></iframe>`,
  }));

  await page.goto(profile);
  for (const title of ["Location search", "Saved map embed"]) {
    await expect(page.frameLocator(`iframe[title="${title}"]`)
      .getByRole("heading", { name: "Listing location map" })).toBeVisible();
  }
});
