import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityPage, { listingAvatar } from "./CommunityPage";
import { createCommunityComment, createCommunityPost, deleteCommunityPost, getCommunityPosts, getListings, getMyListings } from "../data/repository";

const session = vi.hoisted(() => ({ authenticated: true, available: false, actorId: 0 }));

const freshFruitPost = { id: 7, listingId: 42, listingSlug: "james-local-fruits", listingTitle: "James Local Fruits", text: "Fresh fruit today", type: "status", mediaUrl: "https://connect767.com/full-feed-image.jpg", comments: [{ id: 11, parentId: 0, name: "Alex", text: "Is delivery available?", reactions: {} }] };

vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: session.authenticated }),
}));

vi.mock("../components/network/NetworkProvider", () => ({
  NetworkIdentityPicker: () => <span>Acting as</span>,
}));

vi.mock("../components/network/useNetwork", () => ({
  useNetwork: () => ({ actorId: session.actorId, available: session.available }),
}));

vi.mock("../components/network/ProfileNetworkActions", () => ({ default: ({ profile }) => <button type="button">Follow {profile.title}</button> }));

vi.mock("../components/community/NetworkAlertsInbox", () => ({ default: () => <span>Network alerts</span> }));

vi.mock("../data/repository", () => ({
  createCommunityComment: vi.fn(),
  createCommunityPost: vi.fn(),
  deleteCommunityPost: vi.fn().mockResolvedValue({ deleted: true }),
  getCommunityPosts: vi.fn(),
  getListings: vi.fn().mockResolvedValue([]),
  getMyListings: vi.fn(),
  reportCommunityPost: vi.fn().mockResolvedValue({ reported: true }),
  toggleCommunityBookmark: vi.fn().mockResolvedValue({ bookmarked: true }),
  toggleCommunityFollow: vi.fn().mockResolvedValue({ following: true }),
  toggleCommunityReaction: vi.fn(),
  toggleCommunityRepost: vi.fn().mockResolvedValue({ reposted: true, count: 1 }),
  updateCommunityPost: vi.fn().mockResolvedValue({ id: 7, text: "Updated post" }),
}));

describe("CommunityPage composer menus", () => {
  beforeEach(() => {
    localStorage.clear();
    session.authenticated = true;
    session.available = false;
    session.actorId = 0;
    vi.mocked(getCommunityPosts).mockReset().mockResolvedValue({ posts: [{ ...freshFruitPost, createdAt: new Date().toISOString() }], totalPages: 1 });
    vi.mocked(getMyListings).mockResolvedValue([
      { id: 42, title: "James Local Fruits", slug: "james-local-fruits", status: "publish", logo: "", coverPhoto: "https://connect767.com/james-cover.jpg" },
    ]);
    vi.mocked(getListings).mockResolvedValue([
      { id: 84, title: "Sadick Eustache", slug: "sadick-eustache", status: "publish", logo: "https://connect767.com/sadick-profile.jpg", location: "Houston, Texas" },
    ]);
    vi.mocked(createCommunityPost).mockResolvedValue({ id: 99, listingId: 42, listingSlug: "james-local-fruits", listingTitle: "James Local Fruits", text: "Animated announcement", type: "status", fontStyle: "editorial", mediaUrl: "blob:community-gif", createdAt: new Date().toISOString(), comments: [] });
    vi.mocked(createCommunityComment).mockResolvedValue({ id: 12, parentId: 11, name: "You", text: "Yes 🎉", mediaUrl: "blob:comment-photo", reactions: {} });
  });

  afterEach(() => vi.restoreAllMocks());

  it("loads and paginates Following for the selected public identity", async () => {
    session.actorId = 84;
    session.available = true;
    vi.mocked(getCommunityPosts).mockImplementation(async ({ tab, page }) => ({
      posts: [{ ...freshFruitPost, text: tab === "following" ? `Followed update ${page}` : freshFruitPost.text }],
      totalPages: tab === "following" ? 2 : 1,
    }));
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    await screen.findByText(freshFruitPost.text);
    fireEvent.click(screen.getByRole("button", { name: "Feed view: For you" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Following" }));
    expect(await screen.findByText("Followed update 1")).toBeInTheDocument();
    expect(screen.queryByText(freshFruitPost.text)).not.toBeInTheDocument();
    expect(getCommunityPosts).toHaveBeenCalledWith({ tab: "following", type: "", actorId: 84, page: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Followed update 2")).toBeInTheDocument();
    expect(getCommunityPosts).toHaveBeenCalledWith({ tab: "following", type: "", actorId: 84, page: 2 });
  });

  it("suggests public discovery profiles when Following is empty", async () => {
    session.available = true;
    const discoveryPost = { ...freshFruitPost, listingId: 84, listingTitle: "Alex Example", listingSlug: "alex-example" };
    vi.mocked(getCommunityPosts).mockImplementation(async ({ tab }) => tab === "following"
      ? { posts: [], totalPages: 0 } : { posts: [discoveryPost], totalPages: 1 });
    render(<MemoryRouter initialEntries={["/community?view=following"]}><CommunityPage /></MemoryRouter>);

    expect(await screen.findByText("No updates from followed profiles yet")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Alex Example" })).toHaveAttribute("href", "/listings/alex-example");
    expect(screen.getByRole("button", { name: "Follow Alex Example" })).toBeInTheDocument();
  });

  it("prompts guests to sign in and return to Following", async () => {
    session.authenticated = false;
    render(<MemoryRouter initialEntries={["/community?view=following"]}><CommunityPage /></MemoryRouter>);

    expect(await screen.findByRole("link", { name: "Sign in to follow profiles" })).toHaveAttribute("href", "/auth/login?redirect=%2Fcommunity%3Fview%3Dfollowing&member=1");
    expect(getCommunityPosts).not.toHaveBeenCalled();
  });

  it("shows only one attachment or feeling panel at a time", async () => {
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    const composer = await screen.findByLabelText("Status update. Type @ to mention a business.");
    expect(screen.queryByRole("button", { name: /attach/i })).not.toBeInTheDocument();
    expect(composer).toHaveAttribute("aria-expanded", "false");
    fireEvent.focus(composer);
    expect(composer).toHaveAttribute("aria-expanded", "true");
    const attachButton = await screen.findByRole("button", { name: /attach/i });
    fireEvent.click(attachButton);
    expect(screen.getByRole("menu", { name: "Attach to update" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Feeling" }));
    expect(screen.queryByRole("menu", { name: "Attach to update" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Choose a feeling or activity" })).toBeInTheDocument();

    fireEvent.click(attachButton);
    expect(screen.getByRole("menu", { name: "Attach to update" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("group", { name: "Choose a feeling or activity" })).not.toBeInTheDocument());
  });

  it("keeps every mobile feed filter and composer mode interactive", async () => {
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);
    const composer = await screen.findByLabelText("Status update. Type @ to mention a business.");
    const consolidatedFilters = screen.getByRole("region", { name: "Community feed filters" });
    expect(consolidatedFilters).toContainElement(screen.getByRole("button", { name: "Feed view: For you" }));
    expect(consolidatedFilters).toContainElement(screen.getByRole("button", { name: "Post type: Latest" }));

    for (const label of ["Following", "Latest", "Trending", "Businesses", "Community", "For you"]) {
      fireEvent.click(screen.getByRole("button", { name: /^Feed view:/ }));
      fireEvent.click(screen.getByRole("menuitemradio", { name: label }));
      expect(screen.getByRole("button", { name: `Feed view: ${label}` })).toHaveAttribute("aria-expanded", "false");
    }

    for (const label of ["Offers", "Opportunities", "Events", "Announcements", "Requests", "Latest"]) {
      fireEvent.click(screen.getByRole("button", { name: /^Post type:/ }));
      fireEvent.click(screen.getByRole("menuitemradio", { name: label }));
      expect(screen.getByRole("button", { name: `Post type: ${label}` })).toHaveAttribute("aria-expanded", "false");
    }

    fireEvent.click(screen.getByRole("button", { name: "Feed view: For you" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Community" }));
    fireEvent.click(screen.getByRole("button", { name: "Post type: Latest" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Requests" }));
    expect(screen.getByRole("button", { name: "Feed view: For you" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post type: Requests" })).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "Offer" })).not.toBeInTheDocument();
    fireEvent.change(composer, { target: { value: "Fresh fruit boxes available today" } });
    const offerButton = await screen.findByRole("button", { name: "Offer" });
    fireEvent.click(offerButton);
    expect(offerButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByPlaceholderText(/Describe your offer/i)).toBeInTheDocument();
    expect(screen.getByText("Offer details")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Price"), { target: { value: "$25" } });
    expect(screen.getByLabelText("Price")).toHaveValue("$25");

    expect(screen.getByRole("button", { name: "Post offer" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Announcement" }));
    expect(screen.getByPlaceholderText(/important announcement/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Request" }));
    expect(screen.getByPlaceholderText(/what you need/i)).toBeInTheDocument();
  });

  it("connects each trending shortcut to a working feed filter", async () => {
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    fireEvent.click(await screen.findByRole("button", { name: /^Holiday services/ }));
    expect(screen.getByRole("button", { name: "Feed view: Trending" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post type: Offers" })).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^#ShopLocal767/ }));
    expect(screen.getByRole("button", { name: "Post type: Latest" })).toBeInTheDocument();
  });

  it("starts the post cards directly below the composer without a redundant feed heading", async () => {
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    await screen.findByLabelText("Status update. Type @ to mention a business.");
    expect(screen.queryByRole("heading", { name: "Latest updates" })).not.toBeInTheDocument();
    expect(document.getElementById("community-feed-updates")).toBeInTheDocument();
  });

  it("shows feed images in their entirety instead of cropping them", async () => {
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);
    const image = await screen.findByAltText("Update from James Local Fruits");
    expect(image).toHaveClass("h-auto", "w-full", "object-contain");
    expect(image).not.toHaveClass("object-cover");
  });

  it("brands every shared post header with the official community favicon link", async () => {
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);
    const brandLink = await screen.findByRole("link", { name: "Connect767.com Community Feed" });
    expect(brandLink).toHaveAttribute("href", "/community");
    expect(brandLink).toHaveClass("focus-visible:ring-2");
    expect(brandLink).toHaveTextContent(".com");
    const favicon = brandLink.querySelector("img");
    expect(favicon).toHaveAttribute("src", "/connect767-favicon.png");
    expect(favicon).toHaveClass("h-5", "w-5", "sm:h-6", "sm:w-6");
  });

  it("adds emojis and attachments when replying to a comment", async () => {
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:comment-photo") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    fireEvent.click(await screen.findByRole("button", { name: "Show comments" }));
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByText(/Replying to/)).toHaveTextContent("Alex");

    fireEvent.click(screen.getByRole("button", { name: "Add emoji to comment" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add Celebrate emoji" }));
    const replyBox = screen.getByRole("textbox", { name: "Reply to Alex" });
    expect(replyBox).toHaveValue("🎉 ");
    fireEvent.change(replyBox, { target: { value: "Yes 🎉" } });

    fireEvent.click(screen.getByRole("button", { name: "Attach to comment" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Photo" }));
    const photo = new File(["photo"], "delivery.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Attach a photo to comment"), { target: { files: [photo] } });
    expect(await screen.findByAltText("Comment attachment preview")).toHaveAttribute("src", "blob:comment-photo");

    fireEvent.click(screen.getAllByRole("button", { name: "Reply" }).at(-1));
    await waitFor(() => expect(createCommunityComment).toHaveBeenCalledWith(7, "Yes 🎉", 11, {
      attachment: photo,
      attachmentType: "image",
    }));
    expect(await screen.findByAltText("Comment attachment")).toHaveAttribute("src", "blob:comment-photo");
    expect(screen.getByAltText("Comment attachment")).toHaveClass("h-auto", "object-contain");
  });

  it("provides owner post options and deletes only after confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    fireEvent.click(await screen.findByRole("button", { name: "Post options" }));
    expect(screen.getByRole("menuitem", { name: "Save post" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Copy post link" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Hide this post" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Edit post" })).toBeInTheDocument();

    const deleteButton = await screen.findByRole("menuitem", { name: "Delete post" });
    fireEvent.click(deleteButton);
    await waitFor(() => expect(deleteCommunityPost).toHaveBeenCalledWith(7));
  });

  it("uses the cover photo when a listing has no profile image and supports inline directory tags", async () => {
    expect(listingAvatar({ logo: "", coverPhoto: "cover.jpg", image: "fallback.jpg" })).toBe("cover.jpg");
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    expect(await screen.findByAltText("James Local Fruits profile")).toHaveAttribute("src", "https://connect767.com/james-cover.jpg");
    const composer = screen.getByLabelText("Status update. Type @ to mention a business.");
    fireEvent.change(composer, { target: { value: "@sadick", selectionStart: 7 } });

    const result = await screen.findByRole("option", { name: /Sadick Eustache/i });
    expect(result.querySelector("img")).toHaveAttribute("src", "https://connect767.com/sadick-profile.jpg");
    fireEvent.click(result);
    expect(composer).toHaveValue("@Sadick Eustache ");
  });

  it("adds the directory-wide audience tag from @@everyone", async () => {
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    const composer = await screen.findByLabelText("Status update. Type @ to mention a business.");
    fireEvent.change(composer, { target: { value: "New opportunity @@ever", selectionStart: 22 } });

    const everyone = await screen.findByRole("option", { name: /@everyone/i });
    fireEvent.click(everyone);
    expect(composer).toHaveValue("New opportunity @everyone ");
    expect(screen.getByText("everyone")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove everyone" }));
    expect(composer).toHaveValue("New opportunity ");
    expect(screen.queryByRole("button", { name: "Remove everyone" })).not.toBeInTheDocument();
  });

  it("exits the mention picker without tagging anyone", async () => {
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    const composer = await screen.findByLabelText("Status update. Type @ to mention a business.");
    fireEvent.change(composer, { target: { value: "@ev", selectionStart: 3 } });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel mention without tagging" }));
    expect(composer).toHaveValue("");
    expect(screen.queryByRole("listbox", { name: "Directory listing suggestions" })).not.toBeInTheDocument();

    fireEvent.change(composer, { target: { value: "Before @high", selectionStart: 12 } });
    fireEvent.keyDown(composer, { key: "Escape" });
    expect(composer).toHaveValue("Before ");
    expect(screen.queryByRole("listbox", { name: "Directory listing suggestions" })).not.toBeInTheDocument();
  });

  it("allows document attachments on every post type", async () => {
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    fireEvent.focus(await screen.findByLabelText("Status update. Type @ to mention a business."));
    fireEvent.click(await screen.findByRole("button", { name: "Offer" }));
    fireEvent.click(screen.getByRole("button", { name: /attach/i }));
    expect(screen.getByRole("menuitem", { name: /File PDF, Word, Excel/i })).toBeInTheDocument();

    const documentFile = new File(["job-description"], "job-description.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Attach a document"), { target: { files: [documentFile] } });
    expect(screen.getByText("job-description.pdf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /File added/i })).toBeInTheDocument();

    for (const postType of ["General Post", "Announcement", "Request", "Event", "Opportunity"]) {
      fireEvent.click(screen.getByRole("button", { name: postType }));
      expect(screen.getByText("job-description.pdf")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /File added/i }));
      expect(screen.getByRole("menuitem", { name: /File PDF, Word, Excel/i })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /File added/i }));
    }
  });

  it("applies a post font style and attaches an animated GIF", async () => {
    const objectUrl = vi.fn(() => "blob:community-gif");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: objectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    render(<MemoryRouter><CommunityPage /></MemoryRouter>);

    const composer = await screen.findByLabelText("Status update. Type @ to mention a business.");
    fireEvent.change(composer, { target: { value: "Animated announcement" } });
    fireEvent.change(screen.getByLabelText("Post font style"), { target: { value: "editorial" } });
    expect(composer).toHaveClass("font-heading");

    fireEvent.click(screen.getByRole("button", { name: /^attach/i }));
    expect(screen.getByRole("menuitem", { name: /GIF Upload an animated GIF/i })).toBeInTheDocument();
    const gif = new File(["GIF89a"], "launch.gif", { type: "image/gif" });
    fireEvent.change(screen.getByLabelText("Attach a GIF"), { target: { files: [gif] } });
    expect(await screen.findByAltText("Animated GIF preview")).toHaveAttribute("src", "blob:community-gif");
    expect(screen.getByRole("button", { name: /GIF added/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Post update" }));
    await waitFor(() => expect(createCommunityPost).toHaveBeenCalledWith(expect.objectContaining({ fontStyle: "editorial", image: gif })));
    expect(objectUrl).toHaveBeenCalledWith(gif);
  });
});
