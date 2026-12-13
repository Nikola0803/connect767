import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  customClient: { get: vi.fn(), post: vi.fn() },
  wpClient: { get: vi.fn(), post: vi.fn() },
  wcStoreClient: { get: vi.fn() },
}));

vi.mock("../lib/config", () => ({ isLiveApi: true }));
vi.mock("../lib/apiClient", () => ({
  ...api,
  getStoredUser: vi.fn(),
}));

import { saveServerListingDraft } from "./repository";

describe("server listing drafts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("saves the resumable listing fields under the authenticated draft", async () => {
    api.customClient.post.mockResolvedValue({ id: 72, status: "draft" });

    await saveServerListingDraft({
      clientDraftId: "12345678-1234-1234-1234-123456789abc",
      listingId: 72,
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
      step: 3,
      form: expect.objectContaining({
        businessName: "Island Studio",
        description: "Custom design services",
        sellProducts: true,
        bookingEnabled: true,
      }),
    }));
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
    expect(JSON.parse(payload.get("existingGallery"))).toEqual([
      { url: "https://cdn.example.com/already-saved.jpg", alt: "Saved photo" },
    ]);
    expect(options).toEqual(expect.objectContaining({ timeoutMs: expect.any(Number) }));
  });
});
