import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getNetworkIdentities, getNetworkList, getNetworkStatus, mutateNetwork } from "../../data/network";
import { SavedListingsProvider } from "../../hooks/useSavedListings";
import { mapListingDetail } from "../../lib/mappers";
import ListingProfile from "../ListingProfile";
import { NetworkIdentityPicker, NetworkProvider } from "./NetworkProvider";
import ProfileNetworkActions from "./ProfileNetworkActions";

const session = vi.hoisted(() => ({ authenticated: true }));
vi.mock("../../hooks/useAuth", () => ({ useAuth: () => ({ isAuthenticated: session.authenticated }) }));
vi.mock("../../lib/apiClient", async (importOriginal) => ({ ...await importOriginal(), getStoredUser: () => ({ id: 18 }) }));
vi.mock("../../lib/config", async (importOriginal) => ({ ...await importOriginal(), isLiveApi: true }));
vi.mock("../ListingProducts", () => ({ default: () => null }));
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

function renderListing() {
  renderNetwork(<SavedListingsProvider><ListingProfile data={mapListingDetail(profile)} /></SavedListingsProvider>);
  return within(screen.getByRole("navigation", { name: "Profile sections" }));
}

beforeEach(() => {
  session.authenticated = true;
  sessionStorage.clear();
  vi.resetAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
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
    getNetworkStatus.mockResolvedValueOnce({ profiles: { 55: status } })
      .mockResolvedValue({ profiles: { 55: { ...status, followers: 2, viewerFollowing: true } } });
    mutateNetwork.mockRejectedValueOnce(new Error("Offline"));
    mutateNetwork.mockResolvedValueOnce({ ...status, followers: 2, viewerFollowing: true });
    const sections = renderListing();
    const toolbar = within(screen.getByRole("group", { name: "Profile actions" }));
    expect(toolbar.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(toolbar.getByRole("button", { name: "Share" })).toBeInTheDocument();
    fireEvent.click(await toolbar.findByRole("button", { name: "Follow", exact: true }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
    expect(sections.getByRole("button", { name: /Followers\s+1/i })).toBeInTheDocument();
    expect(toolbar.getByRole("button", { name: "Follow", exact: true })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toolbar.getByRole("button", { name: "Follow", exact: true }));
    expect(await toolbar.findByRole("button", { name: "Following", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(await sections.findByRole("button", { name: /Followers\s+2/i })).toBeInTheDocument();
    expect(mutateNetwork).toHaveBeenCalledWith(0, 55, "follow", undefined);
  });

  it("uses the chosen identity for connection requests and cancellation", async () => {
    mutateNetwork.mockResolvedValueOnce({ ...status, connectionState: "pending", canConnect: true });
    mutateNetwork.mockResolvedValueOnce({ ...status, canConnect: true });
    renderNetwork(<><NetworkIdentityPicker inAccountMenu /><ProfileNetworkActions profile={profile} /></>);
    const picker = await screen.findByLabelText("Switch listing");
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

  it("opens each public relationship tab on demand and paginates profile links", async () => {
    getNetworkList.mockResolvedValueOnce({ items: [actor], page: 1, hasMore: true });
    getNetworkList.mockResolvedValueOnce({ items: [{ id: 31, title: "Coastal Workshop", slug: "coastal-workshop" }], page: 2, hasMore: false });
    getNetworkList.mockResolvedValueOnce({ items: [], page: 1, hasMore: false });
    const sections = renderListing();
    const followers = await sections.findByRole("button", { name: /Followers\s+1/i });
    const following = sections.getByRole("button", { name: /Following\s+2/i });
    expect(sections.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-current", "location");
    expect(getNetworkList).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Acting as")).not.toBeInTheDocument();
    expect(screen.queryByText("Professional profile", { exact: true })).not.toBeInTheDocument();

    fireEvent.click(followers);
    expect(followers).toHaveAttribute("aria-current", "location");
    expect(await screen.findByRole("link", { name: /Roseau Studio/ })).toHaveAttribute("href", "/listings/roseau-studio");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("link", { name: /Coastal Workshop/ })).toHaveAttribute("href", "/listings/coastal-workshop");
    await waitFor(() => expect(getNetworkList).toHaveBeenCalledWith(expect.objectContaining({ actorId: 0, profileId: 55, page: 2, kind: "followers" }), expect.any(AbortSignal)));

    fireEvent.click(following);
    expect(following).toHaveAttribute("aria-current", "location");
    expect(followers).not.toHaveAttribute("aria-current");
    expect(await screen.findByText("No followed profiles to display.")).toBeInTheDocument();
    expect(getNetworkList).toHaveBeenLastCalledWith(expect.objectContaining({ actorId: 0, profileId: 55, page: 1, kind: "following" }), expect.any(AbortSignal));
  });

  it("keeps relationship tabs visible without requesting a private list", async () => {
    getNetworkStatus.mockResolvedValue({ profiles: { 55: { ...status, canViewLists: false } } });
    const sections = renderListing();
    fireEvent.click(await sections.findByRole("button", { name: /Followers\s+1/i }));
    expect(screen.getByText("This list is private.")).toBeInTheDocument();
    fireEvent.click(sections.getByRole("button", { name: /Following\s+2/i }));
    expect(screen.getByText("This list is private.")).toBeInTheDocument();
    expect(getNetworkList).not.toHaveBeenCalled();
  });
});
