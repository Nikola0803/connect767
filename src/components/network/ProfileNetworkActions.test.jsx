import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getNetworkIdentities, getNetworkList, getNetworkStatus, mutateNetwork } from "../../data/network";
import { NetworkProvider } from "./NetworkProvider";
import ProfileNetworkActions from "./ProfileNetworkActions";

const session = vi.hoisted(() => ({ authenticated: true }));
vi.mock("../../hooks/useAuth", () => ({ useAuth: () => ({ isAuthenticated: session.authenticated }) }));
vi.mock("../../lib/apiClient", () => ({ getStoredUser: () => ({ id: 18 }) }));
vi.mock("../../lib/config", () => ({ isLiveApi: true }));
vi.mock("../../data/network", () => ({
  getNetworkIdentities: vi.fn(),
  getNetworkList: vi.fn(),
  getNetworkStatus: vi.fn(),
  mutateNetwork: vi.fn(),
}));

const profile = { id: 55, title: "Island Designer", slug: "island-designer" };
const status = {
  id: 55, type: "personal", followers: 1, following: 2, viewerFollowing: false,
  connectionState: "none", canFollow: true, canViewLists: true, canConnect: false,
};
const actor = { id: 30, title: "Roseau Studio", slug: "roseau-studio", type: "personal" };

function renderNetwork(children = <ProfileNetworkActions profile={profile} />) {
  render(<MemoryRouter><NetworkProvider>{children}</NetworkProvider></MemoryRouter>);
}

beforeEach(() => {
  session.authenticated = true;
  sessionStorage.clear();
  vi.resetAllMocks();
  getNetworkIdentities.mockResolvedValue({ profiles: [actor] });
  getNetworkStatus.mockImplementation(async (ids, actorId) => ({
    profiles: Object.fromEntries(ids.map((id) => [id, { ...status, id, canConnect: actorId === 30 }])),
  }));
});

describe("profile network controls", () => {
  it("returns guests to the exact profile when signing in", async () => {
    session.authenticated = false;
    renderNetwork();
    expect(await screen.findByRole("link", { name: "Sign in to follow Island Designer" }))
      .toHaveAttribute("href", "/auth/login?redirect=%2Flistings%2Fisland-designer&member=1");
    expect(screen.getByRole("link", { name: "Sign in to connect" }))
      .toHaveAttribute("href", "/auth/login?redirect=%2Flistings%2Fisland-designer");
    expect(getNetworkIdentities).not.toHaveBeenCalled();
  });

  it("keeps the count and button intact after a failed follow, then uses server totals", async () => {
    mutateNetwork.mockRejectedValueOnce(new Error("Offline"));
    mutateNetwork.mockResolvedValueOnce({ ...status, followers: 2, viewerFollowing: true });
    renderNetwork();
    fireEvent.click(await screen.findByRole("button", { name: "Follow", exact: true }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
    expect(screen.getByRole("button", { name: "1 follower" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Follow", exact: true })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Follow", exact: true }));
    expect(await screen.findByRole("button", { name: "Following", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "2 followers" })).toBeInTheDocument();
    expect(mutateNetwork).toHaveBeenCalledWith(0, 55, "follow", undefined);
  });

  it("uses the chosen identity for connection requests and cancellation", async () => {
    mutateNetwork.mockResolvedValueOnce({ ...status, connectionState: "pending", canConnect: true });
    mutateNetwork.mockResolvedValueOnce({ ...status, canConnect: true });
    renderNetwork();
    const picker = await screen.findByLabelText("Acting as");
    expect(picker).toHaveValue("0");
    expect(screen.queryByRole("button", { name: "Connect", exact: true })).not.toBeInTheDocument();
    fireEvent.change(picker, { target: { value: "30" } });
    fireEvent.click(await screen.findByRole("button", { name: "Connect", exact: true }));
    expect(await screen.findByText("Request Pending")).toBeInTheDocument();
    expect(mutateNetwork).toHaveBeenCalledWith(30, 55, "connect", undefined);
    fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));
    expect(await screen.findByRole("button", { name: "Connect", exact: true })).toBeInTheDocument();
    expect(mutateNetwork).toHaveBeenCalledWith(30, 55, "cancel", undefined);
  });

  it("batches visible cards into one lookup and keeps controls separate", async () => {
    renderNetwork(<>
      <section aria-label="First card"><ProfileNetworkActions compact profile={profile} /></section>
      <section aria-label="Second card"><ProfileNetworkActions compact profile={{ id: 64, slug: "test-owner", title: "Test Owner" }} /></section>
    </>);
    expect(await within(screen.getByRole("region", { name: "Second card" })).findByRole("button", { name: "Follow" })).toBeInTheDocument();
    expect(getNetworkStatus).toHaveBeenCalledTimes(1);
    expect(getNetworkStatus).toHaveBeenCalledWith([55, 64], 0);
  });

  it("loads public followers in pages with links to their profiles", async () => {
    getNetworkList.mockResolvedValueOnce({ items: [actor], page: 1, hasMore: true });
    getNetworkList.mockResolvedValueOnce({ items: [profile], page: 2, hasMore: false });
    renderNetwork();
    fireEvent.click(await screen.findByRole("button", { name: "1 follower" }));
    expect(await screen.findByRole("link", { name: /Roseau Studio/ })).toHaveAttribute("href", "/listings/roseau-studio");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("link", { name: /Island Designer/ })).toHaveAttribute("href", "/listings/island-designer");
    await waitFor(() => expect(getNetworkList).toHaveBeenCalledWith(expect.objectContaining({ actorId: 0, profileId: 55, page: 2, kind: "followers" }), expect.any(AbortSignal)));
  });
});
