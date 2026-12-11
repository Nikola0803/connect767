import { expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("long listing names wrap in the public profile heading", async ({ page }) => {
  const title = "Yamaha Engines: Outboard Service, Marine Repairs, Parts, and Preventive Maintenance";
  const slug = "marine-service-profile";

  await mockCms(page, {
    "GET /wp/v2/listing": [{
      id: 200,
      slug,
      title: { rendered: title },
      content: { rendered: "Marine engine service and repair." },
      meta: { logo: "/connect767-favicon.png", verified: true },
    }],
  });

  await page.setViewportSize({ width: 320, height: 900 });
  await openRoute(page, `${mockCmsUrl}/listings/${slug}`);
  const heading = page.getByRole("heading", { level: 1 });
  const name = heading.getByText(title, { exact: true });
  await expect(name).toBeVisible();
  await expect(page.getByRole("button", { name: /\bSave$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();

  for (const width of [320, 884, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => name.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeLessThanOrEqual(1);
    await expectReflow(page, `listing profile at ${width}px`);
  }
});
