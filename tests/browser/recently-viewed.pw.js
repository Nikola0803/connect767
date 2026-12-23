import { expect, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("recently viewed names and card actions match the directory preview", async ({ page }) => {
  await mockCms(page, {
    "GET /wp/v2/listing": [{ id: 212, slug: "studio", title: { rendered: "Island Studio" }, acf: {} }],
  });
  await page.addInitScript(() => {
    localStorage.setItem("c767_recently_viewed", JSON.stringify([
      { type: "listing", slug: "studio", title: "Island Studio", verified: true, bookingEnabled: true },
      { type: "product", slug: "tee", title: "Island Tee" },
    ]));
  });
  const directory = await openRoute(page, `${mockCmsUrl}/listings`, "Island Studio");
  const name = directory.getByRole("heading", { name: "Island Studio" });
  const size = await name.evaluate((element) => getComputedStyle(element).fontSize);
  const buttonStyles = await directory.getByText("View profile", { exact: true }).evaluate((element) => {
    const styles = getComputedStyle(element);
    return Object.fromEntries(["height", "font-size", "border-radius", "background-color", "padding-inline"]
      .map((property) => [property, styles.getPropertyValue(property)]));
  });
  const home = await openRoute(page, mockCmsUrl, "Recently viewed");
  const recent = home.getByRole("region", { name: "Recently viewed" });
  for (const title of ["Island Studio", "Island Tee"]) {
    await expect(recent.getByText(title, { exact: true })).toHaveCSS("font-size", size);
  }
  const recentListing = recent.getByRole("link", { name: /Island Studio/ });
  const recentProduct = recent.getByRole("link", { name: /Island Tee/ });
  await expect(recentListing).toHaveAttribute("href", "/listings/studio");
  await expect(recentProduct).toHaveAttribute("href", "/shop/tee");
  for (const [property, value] of Object.entries(buttonStyles)) {
    await expect(recentListing.getByText("View profile", { exact: true })).toHaveCSS(property, value);
    await expect(recentProduct.getByText("View product", { exact: true })).toHaveCSS(property, value);
  }
  const booking = recentListing.getByText("Book · Free · 30 min", { exact: true });
  await expect(booking).toHaveCSS("height", buttonStyles.height);
  await expect(booking).toHaveCSS("font-size", buttonStyles["font-size"]);
});

test("recently viewed shop and directory photos fit the directory's 4:3 frame", async ({ page }) => {
  await mockCms(page, { "GET /wp/v2/listing": [] });
  const photo = (width, height) =>
    "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="teal"/></svg>`);
  await page.addInitScript((items) => {
    localStorage.setItem("c767_recently_viewed", JSON.stringify(items));
  }, [
    { type: "product", slug: "tee", title: "Island Tee", image: photo(600, 900) },
    { type: "listing", slug: "studio", title: "Island Studio", image: photo(1600, 900), price: "$$" },
    { type: "listing", slug: "salon", title: "Island Salon", image: photo(800, 1000), price: "$" },
    { type: "listing", slug: "tours", title: "Island Tours", image: photo(1600, 1200), price: "$$$" },
  ]);

  const main = await openRoute(page, mockCmsUrl, "Recently viewed");
  const section = main.getByRole("region", { name: "Recently viewed" });
  await expect(section.getByTitle("Price level")).toHaveCount(0);
  for (const title of ["Island Tee", "Island Studio", "Island Salon", "Island Tours"]) {
    const image = section.getByRole("link", { name: new RegExp(title) }).locator("img.object-contain");
    await image.evaluate((img) => img.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect.poll(() => image.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(image).toHaveCSS("object-fit", "contain");
    const [width, height, photoWidth, photoHeight] = await image.evaluate((img) =>
      [img.parentElement.clientWidth, img.parentElement.clientHeight, img.clientWidth, img.clientHeight]);
    expect(width).toBeGreaterThan(0);
    expect(Math.abs(height - width * 0.75)).toBeLessThanOrEqual(1);
    expect([photoWidth, photoHeight]).toEqual([width, height]);
    await expect(image).toHaveCSS("filter", "none");
    const edges = image.locator("..").locator(".listing-cover-edges");
    if (title === "Island Tee" || title === "Island Tours") {
      await expect(edges).toHaveCount(0);
      continue;
    }
    const portrait = title === "Island Salon";
    await expect(edges).toHaveAttribute("data-axis", portrait ? "x" : "y");
    const strips = edges.locator("span");
    await expect(strips).toHaveCount(2);
    for (const strip of await strips.all()) {
      const box = await strip.boundingBox();
      const gap = portrait ? width * 0.2 : height * 0.125;
      expect(Math.abs((portrait ? box.width : box.height) - gap)).toBeLessThan(1.5);
      const blur = await strip.evaluate((el) => getComputedStyle(el, "::before").filter);
      expect(blur).toBe("blur(11px)");
    }
  }
});
