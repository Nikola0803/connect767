import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { getNetworkNotifications } from "../../data/network";
import { markCommunityNotificationsRead } from "../../data/repository";
import NetworkAlertsInbox from "./NetworkAlertsInbox";

vi.mock("../../data/network", () => ({ getNetworkNotifications: vi.fn() }));
vi.mock("../../data/repository", () => ({ markCommunityNotificationsRead: vi.fn() }));

it("links requests to the receiving profile and updates read state", async () => {
  const alert = { id: 7, type: "network_request", actor: "Alex Example", payload: { actorSlug: "alex-example", targetId: 42 }, read: false };
  vi.mocked(getNetworkNotifications)
    .mockResolvedValueOnce({ notifications: [alert], unread: 1, page: 1 })
    .mockResolvedValueOnce({ notifications: [{ ...alert, read: true }], unread: 0, page: 1 });
  vi.mocked(markCommunityNotificationsRead).mockResolvedValueOnce({ read: true });

  render(<MemoryRouter><NetworkAlertsInbox /></MemoryRouter>);
  fireEvent.click(screen.getByText("Network alerts"));

  expect(await screen.findByRole("link", { name: "View request" })).toHaveAttribute("href", "/dashboard/network?tab=incoming&actorId=42");
  fireEvent.click(screen.getByRole("button", { name: /^Mark as read/ }));
  await waitFor(() => expect(screen.queryByRole("button", { name: /^Mark as read/ })).not.toBeInTheDocument());
  expect(markCommunityNotificationsRead).toHaveBeenCalledWith([7]);
  expect(screen.getByText("Alert marked as read.")).toBeInTheDocument();
});

it("shows a private follower anonymously and links only to the receiving profile", async () => {
  vi.mocked(getNetworkNotifications).mockResolvedValueOnce({ page: 1, unread: 1, notifications: [{
    id: 9, type: "network_follow", actor: "Connect767 member", payload: { actorId: 0, targetSlug: "island-makers", targetTitle: "Island Makers" }, read: false,
  }] });

  render(<MemoryRouter><NetworkAlertsInbox /></MemoryRouter>);
  fireEvent.click(screen.getByText("Network alerts"));

  expect(await screen.findByText(/A Connect767 member followed Island Makers/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View your profile" })).toHaveAttribute("href", "/listings/island-makers");
  expect(screen.queryByRole("link", { name: "View follower profile" })).not.toBeInTheDocument();
});
