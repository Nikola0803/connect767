import { capture, expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("a direct or altered receipt link never promises an order or a payment", async ({ page }, testInfo) => {
  for (const query of ["?order=42", "?order=42&payment=quote", "?order=42&payment=local-dominica"]) {
    const main = await openRoute(page, "/checkout/thank-you" + query, /Check your order status/);
    await expect(main).not.toContainText(/Order confirmed|Order reserved|Quote requested|#42/);
    await expect(main.getByRole("link", { name: "Get help" })).toHaveAttribute("href", "/help");
    await expectReflow(page, "Unverified order");
  }
  await capture(page, testInfo, "unverified-order");
});

test("a draft, attachment and delayed reply stay with the original recipient", async ({ page }, testInfo) => {
  const user = { id: 50, email: "member@example.test", name: "Member", accountType: "member" };
  const [first, second] = ["Harbour", "Hill"].map((name, index) => ({
    id: index + 1, otherParticipant: name, listingTitle: name + " Tours",
    listingSlug: name.toLowerCase(), messages: [], lastMessageAt: new Date().toISOString(),
  }));
  const submitted = [];
  let finish;
  let reads = 0;
  const pending = new Promise(resolve => { finish = resolve; });
  await page.addInitScript((member) => {
    localStorage.setItem("c767_auth_token", "fixture-member");
    localStorage.setItem("c767_auth_user", JSON.stringify(member));
  }, user);
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user },
    "GET /connect767/v1/account/state": {},
    "GET /connect767/v1/messages/threads": () => { reads++; return [first, second]; },
    "GET /connect767/v1/messages/threads/1": first,
    "GET /connect767/v1/messages/threads/2": second,
    "POST /connect767/v1/messages/threads/1": async request => {
      submitted.push(request.postData());
      await pending;
      return { id: 19, body: "First recipient only", mine: true };
    },
  });
  await openRoute(page, mockCmsUrl + "/messages?thread=1", /Messages/);
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  const send = page.getByRole("button", { name: "Send message" });
  const choose = async name => {
    const back = page.getByRole("button", { name: "Back to conversations" });
    if (await back.isVisible()) await back.click();
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  };
  await field.fill("First recipient only");
  await page.getByLabel("Message attachments").setInputFiles({
    name: "sample.pdf", mimeType: "application/pdf", buffer: Buffer.from("Synthetic fixture"),
  });
  await expect(page.getByText("sample.pdf", { exact: true })).toBeVisible();
  await choose("Hill");
  await expect(field).toHaveValue("");
  await expect(send).toBeDisabled();
  await expect(page.getByText("sample.pdf", { exact: true })).toHaveCount(0);
  await choose("Harbour");
  await expect(field).toHaveValue("First recipient only");
  await expect(page.getByText("sample.pdf", { exact: true })).toBeVisible();
  try {
    await send.click();
    await expect.poll(() => submitted.length).toBe(1);
    expect(submitted[0]).toContain("sample.pdf");
    await choose("Hill");
    await field.fill("Second recipient");
  } finally {
    finish();
  }
  await expect.poll(() => reads).toBeGreaterThan(1);
  await expect(field).toHaveValue("Second recipient");
  await expect(page.getByText("First recipient only", { exact: true })).toHaveCount(0);
  await expectReflow(page, "Private messages");
  await capture(page, testInfo, "recipient-isolation");
});
