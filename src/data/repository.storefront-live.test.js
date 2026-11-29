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

import { createVendorProduct, getListingProducts, updateMyStorefrontSettings } from "./repository";

describe("live storefront settings persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it("sends every layout value as a JSON field", async () => {
    api.customClient.post.mockResolvedValue({ saved: true });

    await updateMyStorefrontSettings(1593, {
      productGrid: "4",
      imageRatio: "landscape",
      cardCorners: "square",
      contentWidth: "wide",
      defaultTab: "overview",
      featuredProductIds: [10],
      productOrder: [10, 11],
    });

    expect(api.customClient.post).toHaveBeenCalledWith(
      "/vendor-storefronts/1593",
      expect.objectContaining({
        productGrid: "4",
        imageRatio: "landscape",
        cardCorners: "square",
        contentWidth: "wide",
        defaultTab: "overview",
        featuredProductIds: [10],
        productOrder: [10, 11],
      }),
    );
    expect(api.customClient.post.mock.calls[0][1]).not.toBeInstanceOf(FormData);
  });

  it("filters every listing storefront by the selected store country", async () => {
    window.localStorage.setItem("c767_store_country", "DM");
    api.customClient.get.mockResolvedValue([]);

    await getListingProducts("island-gifts");

    expect(api.customClient.get).toHaveBeenCalledWith(
      "/listings/island-gifts/products",
      { store: "DM" },
    );
  });

  it("saves store availability with listing storefront products", async () => {
    api.customClient.post.mockResolvedValue({ id: 42 });

    await createVendorProduct({
      listingId: 7,
      name: "Dominica Gift Box",
      priceCents: 2500,
      storeAvailability: "dominica",
    });

    const payload = api.customClient.post.mock.calls[0][1];
    expect(payload).toBeInstanceOf(FormData);
    expect(payload.get("storeAvailability")).toBe("dominica");
  });
});
