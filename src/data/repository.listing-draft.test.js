import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  customClient: { del: vi.fn(), get: vi.fn(), post: vi.fn() },
  wpClient: { get: vi.fn(), post: vi.fn() },
  wcStoreClient: { get: vi.fn() },
}));

vi.mock("../lib/config", () => ({ isLiveApi: true }));
vi.mock("../lib/apiClient", () => ({
  ...api,
  getStoredUser: vi.fn(),
  getStoredToken: vi.fn(),
}));

import { saveServerListingDraft, lookupServerListingDraft, deleteServerListingDraft, submitListing, updateListing } from "./repository";

describe("server listing drafts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("saves the resumable listing fields under the authenticated draft", async () => {
    api.customClient.post.mockResolvedValue({ id: 72, status: "draft" });

    await saveServerListingDraft({
      clientDraftId: "12345678-1234-1234-1234-123456789abc",
      listingId: 72,
      baseRevision: 1,
      step: 3,
      form: {
        businessName: "Island Studio",
        description: "Custom design services",
        email: "owner@example.com",
        sellProducts: true,
        bookingEnabled: true,
        bookingRateRules: [{ period: "day", startDate: "2026-12-13", endDate: "2026-12-13", priceCents: 5000 }],
        password: "MustNeverLeaveBrowser",
        bookingPayoutAccountNumber: "123456789",
        bookingMeetingUrl: "https://private.example.com",
        logoFile: new File(["logo"], "logo.png", { type: "image/png" }),
      },
    });

    expect(api.customClient.post).toHaveBeenCalledWith("/listings/draft", expect.objectContaining({
      clientDraftId: "12345678-1234-1234-1234-123456789abc",
      listingId: 72,
      baseRevision: 1,
      step: 3,
      form: expect.objectContaining({
        businessName: "Island Studio",
        description: "Custom design services",
        sellProducts: true,
        bookingEnabled: true,
      }),
    }), expect.objectContaining({ cache: 'no-store' }));
    const payload = api.customClient.post.mock.calls[0][1].form;
    expect(payload).not.toHaveProperty("password");
    expect(payload).not.toHaveProperty("bookingPayoutAccountNumber");
    expect(payload).not.toHaveProperty("bookingMeetingUrl");
    expect(payload).not.toHaveProperty("logoFile");
  });

  it("uploads listing media only when an explicit save requests it", async () => {
    api.customClient.post.mockResolvedValue({ id: 73, status: "draft" });
    const logo = new File(["logo"], "logo.png", { type: "image/png" });
    const cover = new File(["cover"], "cover.jpg", { type: "image/jpeg" });
    const gallery = new File(["gallery"], "gallery.jpg", { type: "image/jpeg" });

    await saveServerListingDraft({
      clientDraftId: "12345678-1234-1234-1234-123456789abc",
      listingId: 73,
      baseRevision: 1,
      step: 4,
      includeUploads: true,
      form: {
        businessName: "Island Studio",
        logoFile: logo,
        photoFile: cover,
        galleryFiles: [gallery],
        galleryPreviews: ["https://cdn.example.com/already-saved.jpg"],
        galleryAltByUrl: { "https://cdn.example.com/already-saved.jpg": "Saved photo" },
        password: "MustNeverLeaveBrowser",
      },
    });

    const [, payload, options] = api.customClient.post.mock.calls[0];
    expect(payload).toBeInstanceOf(FormData);
    expect(payload.get("logo")).toBe(logo);
    expect(payload.get("coverPhoto")).toBe(cover);
    expect(payload.getAll("gallery[]")).toEqual([gallery]);
    expect(JSON.parse(payload.get("form"))).not.toHaveProperty("password");
    expect(JSON.parse(payload.get("media")).gallery).toEqual([
      { url: "https://cdn.example.com/already-saved.jpg", alt: "Saved photo" },
      { upload: 0, alt: "" },
    ]);
    expect(options).toEqual(expect.objectContaining({ timeoutMs: expect.any(Number) }));
  });
  const clientDraftId = "12345678-1234-1234-1234-123456789abc";
  it("does not upload media intent or new transforms on text saves", async () => {
    await saveServerListingDraft({ clientDraftId, form: {
      businessName: "Test", photoFile: {}, coverZoom: 2, bookingRateRules: [{ id: "a", accessToken: "x" }],
    }, step: 2 });
    const [, payload] = api.customClient.post.mock.calls[0];
    expect(payload).toMatchObject({ baseRevision: 0, form: { bookingRateRules: [{ id: "a" }] } });
    expect(payload).not.toHaveProperty("media");
    expect(payload.form).not.toHaveProperty("coverZoom");
    expect(payload.form.bookingRateRules[0]).not.toHaveProperty("accessToken");
  });
  it("distinguishes removal from absent media", async () => {
    await saveServerListingDraft({ clientDraftId, listingId: 81, baseRevision: 4, step: 3, includeUploads: true,
      baseForm: { logoPreview: "https://a/logo", photoPreview: "https://a/cover", galleryPreviews: ["https://a/1"] },
      form: { businessName: "Test", logoPreview: "", galleryPreviews: [] } });
    const [, payload] = api.customClient.post.mock.calls[0];
    expect(JSON.parse(payload.get("media"))).toEqual({ logo: "remove", coverPhoto: "keep", gallery: [] });
  });
  it("requires a revision for updates", async () => {
    await expect(saveServerListingDraft({ clientDraftId, listingId: 3, form: {} })).rejects.toThrow();
    expect(api.customClient.post).not.toHaveBeenCalled();
  });
  it("uses non-cacheable lookup and forwards a revision on discard", async () => {
    api.customClient.get.mockResolvedValue({ draft: { revision: 3 } });
    expect(await lookupServerListingDraft(clientDraftId)).toEqual({ revision: 3 });
    expect(api.customClient.get).toHaveBeenCalledWith("/listings/draft", { clientDraftId }, expect.objectContaining({ cache: "no-store", retry: false }));
    await deleteServerListingDraft(81, clientDraftId, 3);
    expect(JSON.parse(api.customClient.del.mock.calls[0][1].body)).toEqual({ clientDraftId, baseRevision: 3 });
  });
  it("does not turn an unconfirmed final submission into another booking request", async () => {
    api.customClient.post.mockResolvedValueOnce({ id: 3, status: "draft" });
    await expect(updateListing(3, { tier: "free", bookingEnabled: false },
      { clientDraftId, completeDraft: true, baseRevision: 3 })).rejects.toThrow("could not be confirmed");
    expect(api.customClient.post).toHaveBeenCalledTimes(1);
  });
  it("does not advance to booking after a failed creation carrying a listing ID", async () => {
    const onCreated = vi.fn();
    const failed = { status: 409, payload: { data: { listingId: 62 } } };
    api.customClient.post.mockRejectedValueOnce(failed);
    await expect(submitListing({ tier: "free" }, { clientDraftId, onCreated })).rejects.toBe(failed);
    expect(onCreated).not.toHaveBeenCalled();
    expect(api.customClient.post).toHaveBeenCalledTimes(1);
  });
});
