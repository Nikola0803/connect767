import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SavedListingsProvider, useSavedListings } from "./useSavedListings";

vi.mock("../lib/apiClient", () => ({ getStoredToken: () => "test" }));
vi.mock("../data/repository", () => ({
  getAccountState: async () => ({ savedListings: [
    { slug: "one", image: "/one.jpg", title: "Updated" },
    { slug: "two", image: "/new.jpg" },
    { slug: "three", image: "/three.jpg", coverFit: "smart" },
  ] }),
  updateAccountState: async () => ({}),
}));

afterEach(() => localStorage.removeItem("c767_saved_listings"));

it("retains a local manual crop only when the synced listing has the same image and no fit", async () => {
  const crop = { coverFit: "cover", coverPosition: "21% 61%", coverZoom: 1.5 };
  localStorage.setItem("c767_saved_listings", JSON.stringify([
    { slug: "one", image: "/one.jpg", ...crop },
    { slug: "two", image: "/old.jpg", ...crop },
    { slug: "three", image: "/three.jpg", ...crop },
  ]));
  const { result } = renderHook(useSavedListings, { wrapper: SavedListingsProvider });
  await waitFor(() => expect(result.current.items).toEqual([
    { slug: "one", image: "/one.jpg", title: "Updated", ...crop },
    { slug: "two", image: "/new.jpg" },
    { slug: "three", image: "/three.jpg", coverFit: "smart" },
  ]));
});
