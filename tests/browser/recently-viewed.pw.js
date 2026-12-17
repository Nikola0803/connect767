import { expect, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("recently viewed shop and directory photos fit the directory's 4:3 frame", async ({ page }) => {
  await mockCms(page, { "GET /wp/v2/listing": [] });
  const photo = (width, height) =>
    "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`);
  await page.addInitScript((items) => {
    localStorage.setItem("c767_recently_viewed", JSON.stringify(items));
  }, [
    { type: "product", slug: "tee", title: "Island Tee", image: photo(600, 900) },
    { type: "listing", slug: "studio", title: "Island Studio", image: photo(1600, 900) },
  ]);

  const main = await openRoute(page, mockCmsUrl, "Recently viewed");
  const section = main.getByRole("region", { name: "Recently viewed" });
  for (const title of ["Island Tee", "Island Studio"]) {
    const image = section.getByRole("link", { name: new RegExp(title) }).locator("img.object-contain");
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((img) => img.decode());
    await expect(image).toHaveCSS("object-fit", "contain");
    const [width, height, photoWidth, photoHeight] = await image.evaluate((img) =>
      [img.parentElement.clientWidth, img.parentElement.clientHeight, img.clientWidth, img.clientHeight]);
    expect(width).toBeGreaterThan(0);
    expect(Math.abs(height - width * 0.75)).toBeLessThanOrEqual(1);
    expect([photoWidth, photoHeight]).toEqual([width, height]);
  }
});
