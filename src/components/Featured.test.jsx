import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import Featured from "./Featured";
import { NetworkContext } from "./network/useNetwork";

vi.mock("../data/repository", () => ({
  getFeaturedListings: async () => [
    { id: 55, slug: "island-tours", title: "Island Tours", badge: "Classified" },
  ],
}));

function renderTrending(authenticated) {
  const network = {
    available: true, ready: true, authenticated, loadStatus: vi.fn(),
    changeRelationship: vi.fn().mockResolvedValue(true),
    statuses: { 55: { data: { type: "business", canFollow: true } } },
  };
  render(
    <NetworkContext.Provider value={network}><Featured /></NetworkContext.Provider>,
    { wrapper: MemoryRouter },
  );
  return network;
}

describe("homepage Trending Listings", () => {
  it("offers Follow next to View profile for eligible members", async () => {
    const network = renderTrending(true);
    const profile = await screen.findByRole("link", { name: "View profile for Island Tours" });
    const follow = screen.getByRole("button", { name: "Follow" });
    expect(follow.parentElement).toBe(profile.parentElement);
    fireEvent.click(follow);
    expect(network.changeRelationship).toHaveBeenCalledWith(55, "follow", undefined);
    await waitFor(() => expect(follow).toBeEnabled());
  });

  it("sends guests to member sign-in with the listing as their return destination", async () => {
    renderTrending(false);
    const follow = await screen.findByRole("link", { name: "Sign in to follow Island Tours" });
    expect(follow).toHaveAttribute("href", "/auth/login?redirect=%2Flistings%2Fisland-tours&member=1");
  });
});
