import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import DirectoryListingCard from "./DirectoryListingCard";
import { NetworkContext } from "./network/useNetwork";

const listing = {
  slug: "island-bookkeeper",
  title: "Island Bookkeeper",
  categorySlug: "accounting-and-bookkeeping",
  parentCategorySlug: "services",
  industrySlug: "accounting-and-bookkeeping",
  industryLabel: "Accounting & Bookkeeping",
  image: "/bookkeeper.jpg",
  price: "$$",
  location: "Roseau, Dominica",
  reviews: "(0)",
};

describe("directory preview actions", () => {
  function renderCard(view, status = {}, authenticated = true) {
    const changeRelationship = vi.fn().mockResolvedValue(true);
    const network = {
      available: true, ready: true, authenticated, loadStatus: vi.fn(), changeRelationship,
      statuses: { 55: { data: { type: "business", canFollow: true, ...status } } },
    };
    render(
      <MemoryRouter>
        <NetworkContext.Provider value={network}>
          <DirectoryListingCard listing={{ ...listing, id: 55 }} showNetwork view={view} />
        </NetworkContext.Provider>
      </MemoryRouter>,
    );
    return changeRelationship;
  }

  it.each([["grid", false], ["list", true]])("keeps the %s follow action separate from the profile link", async (view, following) => {
    const change = renderCard(view, { viewerFollowing: following });
    const follow = screen.getByRole("button", { name: following ? "Following" : "Follow" });
    const profile = screen.getByRole("link", { name: /View profile for Island Bookkeeper/ });
    expect(follow.parentElement).toBe(profile.parentElement);
    expect(follow.closest("a")).toBeNull();
    expect(follow).toHaveAttribute("aria-pressed", String(following));
    expect(profile).toHaveAttribute("href", "/listings/island-bookkeeper");
    fireEvent.click(follow);
    expect(change).toHaveBeenCalledWith(55, following ? "unfollow" : "follow", undefined);
    await waitFor(() => expect(follow).toBeEnabled());
  });

  it("keeps the guest sign-in link independent of profile navigation", () => {
    renderCard("grid", {}, false);
    const signIn = screen.getByRole("link", { name: "Sign in to follow Island Bookkeeper" });
    expect(signIn).toHaveAttribute("href", "/auth/login?redirect=%2Flistings%2Fisland-bookkeeper&member=1");
    expect(signIn.parentElement.closest("a")).toBeNull();
  });

  it.each([{ owner: true }, { blocked: true }])("omits follow for unavailable relationships", (status) => {
    renderCard("grid", status);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View profile/ })).toBeVisible();
  });
});

describe("directory card details", () => {
  it("keeps Classified covers clear even with featured placement", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{ ...listing, badge: "Classified", isFeatured: true }}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByText("Classified")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Classified/)).toBeNull();
    expect(screen.queryByText("Featured")).not.toBeInTheDocument();
  });

  it("shows Featured when it is the listing's standalone promotion", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{ ...listing, badge: "Featured", isFeatured: true }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Featured")).toBeInTheDocument();
    expect(screen.queryByText("Classified")).not.toBeInTheDocument();
  });

  it("never shows Featured on a Free listing", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{ ...listing, badge: "Free", isFeatured: true }}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByText("Featured")).not.toBeInTheDocument();
    expect(screen.queryByText("Classified")).not.toBeInTheDocument();
  });

  it.each([
    ["grid", "4", "4 Yrs. Exp"],
    ["grid", "12", "12 Yrs. Exp"],
    ["list", 1, "1 Yr. Exp"],
  ])("puts industry and experience directly after the title in %s view", (view, yearsExperience, experience) => {
    render(
      <DirectoryListingCard view={view} listing={{ ...listing, yearsExperience }} />,
      { wrapper: MemoryRouter },
    );

    const title = screen.getByRole("heading", { name: listing.title });
    const highlights = screen.getByTestId("listing-highlights");
    expect(title).toAppearBefore(highlights);
    expect(highlights).toHaveTextContent(listing.industryLabel);
    expect(highlights).toHaveTextContent(experience);
    expect(highlights).toAppearBefore(screen.getByText(listing.location));
    expect(screen.queryByText("Services")).not.toBeInTheDocument();
    expect(screen.queryByText("Industry")).not.toBeInTheDocument();
    expect(screen.queryByText("Experience")).not.toBeInTheDocument();
    expect(screen.queryByText("Directory profile")).not.toBeInTheDocument();
  });

  it("uses a known industry before stale legacy category data", () => {
    render(
      <DirectoryListingCard
        listing={{ ...listing, industryLabel: "", parentCategorySlug: "", categorySlug: "other" }}
      />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByTestId("listing-category-industry")).toHaveTextContent(listing.industryLabel);
    expect(screen.queryByText("Other")).not.toBeInTheDocument();
  });

  it.each([
    ["services", "Services"],
    ["other", "Other"],
    ["", "Other"],
  ])("falls back to the parent category %s when the industry is unknown", (parentCategorySlug, label) => {
    render(
      <DirectoryListingCard
        listing={{ ...listing, parentCategorySlug, industrySlug: "unknown-industry", industryLabel: "", categorySlug: "" }}
      />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByTestId("listing-category-industry")).toHaveTextContent(label);
    expect(screen.queryByText("Industry not specified")).not.toBeInTheDocument();
  });

  it("keeps booking details on the card and removes the cover badge", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{
            ...listing,
            bookingEnabled: true,
            bookingPriceCents: 0,
            bookingDurationMinutes: 30,
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByText("Free booking")).not.toBeInTheDocument();
    expect(screen.getByText("Book · Free · 30 min")).toBeInTheDocument();
  });

  it.each(["grid", "list"])("omits price levels, new badges and empty rows in %s view", (view) => {
    render(
      <DirectoryListingCard view={view} listing={{ ...listing, description: "", bookingEnabled: false }} />,
      { wrapper: MemoryRouter },
    );

    expect(screen.queryByTitle("Price level")).not.toBeInTheDocument();
    expect(screen.getByRole("article")).not.toHaveTextContent(listing.price);
    expect(screen.queryByText(/^New(?: listing)?$/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("listing-highlights").textContent.trim()).toBe(listing.industryLabel);
    expect(screen.queryByTestId("listing-description-row")).not.toBeInTheDocument();
    expect(screen.queryByTestId("listing-booking-row")).not.toBeInTheDocument();
  });

  it.each(["grid", "list"])("keeps real ratings, verification and the summary on %s cards", (view) => {
    const description = "Bookkeeping for growing businesses.";
    render(
      <DirectoryListingCard
        view={view}
        listing={{ ...listing, verified: true, rating: 4.8, reviews: "(3)", description }}
      />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByLabelText("Verified profile")).toBeVisible();
    expect(screen.getByText(description)).toHaveClass("line-clamp-2");
    expect(screen.getByRole("article")).toHaveTextContent("4.8");
    expect(screen.getByRole("article")).toHaveTextContent("3 reviews");
  });

  it("shows a rental rate unit instead of an appointment duration", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{
            ...listing,
            bookingEnabled: true,
            bookingType: "rental",
            bookingPriceCents: 20000,
            bookingDurationMinutes: 30,
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Book · $200 USD / night")).toBeInTheDocument();
    expect(screen.queryByText(/30 min/i)).not.toBeInTheDocument();
  });

  it("shows the branded default cover instead of a broken image when no cover was saved", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={{ ...listing, image: "" }} />
      </MemoryRouter>,
    );

    const fallbackCover = screen.getByRole("img", {
      name: "Connect767 default cover for Island Bookkeeper",
    });

    expect(fallbackCover).toBeInTheDocument();
    expect(fallbackCover.closest(".aspect-\\[4\\/3\\]")).toBeInTheDocument();
    expect(fallbackCover.querySelector("img")).toHaveClass("object-cover", "listing-cover-media");
    expect(fallbackCover.querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining("Dominican-Talent-C-Logo.png"),
    );
    expect(fallbackCover.querySelector("img")).not.toHaveClass("object-contain");
    expect(document.querySelector('img[src=""]')).not.toBeInTheDocument();
  });

  it.each([
    ["grid", "smart", 1600, 1200],
    ["grid", "contain", 1672, 941],
    ["grid", "contain", 900, 1200],
    ["list", "smart", 900, 1200],
    ["list", "contain", 1600, 900],
    ["list", undefined, undefined, undefined],
  ])("centers one complete photo in the %s preview with %s fit", (view, fit, width, height) => {
    const photo = {
      ...listing, coverFit: fit, coverPosition: "75% 20%", coverZoom: 1.5,
      coverPhotoWidth: width, coverPhotoHeight: height,
    };
    render(<DirectoryListingCard listing={photo} view={view} />, { wrapper: MemoryRouter });

    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    expect(cover.parentElement).toHaveClass("aspect-[4/3]", "bg-white");
    expect(cover.parentElement.querySelectorAll("img")).toHaveLength(1);
    expect(cover).toHaveClass("listing-cover-media", "object-contain", "object-center");
    expect(cover).not.toHaveClass("object-cover");
    expect(cover.style.transform).toBe("");
    expect(cover.closest("article").querySelector(".bg-gradient-to-t")).toBeNull();
  });

  it.each(["grid", "list"])("applies only the saved Reposition crop to the %s card", (view) => {
    const photo = {
      ...listing, coverFit: "cover", coverPosition: "75% 20%", coverZoom: 1.5,
      coverPhotoWidth: 1600, coverPhotoHeight: 900, coverPhotoSrcSet: "/thumbnail.jpg 400w",
    };
    const { rerender } = render(<DirectoryListingCard listing={photo} view={view} />, { wrapper: MemoryRouter });
    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    Object.defineProperties(cover, {
      naturalWidth: { value: 400 }, naturalHeight: { value: 225 },
    });
    fireEvent.load(cover);
    expect(cover.parentElement).toHaveClass("aspect-[4/3]", "overflow-hidden");
    expect(cover).toHaveClass("listing-cover-media", "object-cover");
    expect(cover).toHaveAttribute("srcset", photo.coverPhotoSrcSet);
    expect(cover).toHaveStyle({ objectPosition: "75% 20%", transform: "scale(1.5)", transformOrigin: "75% 20%" });
    expect(cover.parentElement.querySelector(".listing-cover-edges")).toBeNull();

    rerender(<DirectoryListingCard listing={{ ...photo, coverFit: "smart" }} view={view} />);
    expect(cover).toHaveClass("object-contain", "object-center");
    expect(cover.style.transform).toBe("");
    expect(cover.parentElement.querySelector(".listing-cover-edges")).toHaveAttribute("data-axis", "y");
  });

  it.each([
    [800, 1000, "x", 20],
    [1000, 1000, "x", 12.5],
    [1600, 900, "y", 12.5],
  ])("fills only the unused margins of a %i × %i preview", (width, height, axis, gap) => {
    render(<DirectoryListingCard listing={listing} />, { wrapper: MemoryRouter });
    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    const frame = cover.parentElement;
    expect(frame.querySelector(".listing-cover-edges")).toBeNull();
    Object.defineProperties(cover, {
      naturalWidth: { value: width },
      naturalHeight: { value: height },
      currentSrc: { value: "https://example.test/thumbnail.jpg" },
    });
    fireEvent.load(cover);
    const edges = frame.querySelector(".listing-cover-edges");
    expect(edges).toHaveAttribute("aria-hidden", "true");
    expect(edges).toHaveAttribute("data-axis", axis);
    expect(parseFloat(edges.style.getPropertyValue("--edge-size"))).toBeCloseTo(gap);
    expect(edges.style.getPropertyValue("--edge-photo")).toContain(cover.currentSrc);
    expect(frame.querySelectorAll("img")).toHaveLength(1);
    expect(cover).toHaveClass("object-contain", "object-center");

    fireEvent.error(cover);
    expect(frame.querySelector(".listing-cover-edges")).toBeNull();
  });

  it("uses proportional thumbnails and retries the original when a rendition is cropped", () => {
    const photo = {
      ...listing, coverPhotoWidth: 1448, coverPhotoHeight: 1086,
      coverPhotoSrcSet: "/small.jpg 375w, /bookkeeper.jpg 1448w",
    };
    render(<DirectoryListingCard listing={photo} />, { wrapper: MemoryRouter });
    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    Object.defineProperty(cover, "naturalWidth", { configurable: true, value: 375 });
    Object.defineProperty(cover, "naturalHeight", { configurable: true, value: 281 });
    fireEvent.load(cover);
    expect(cover).toHaveAttribute("srcset", photo.coverPhotoSrcSet);
    expect(cover.parentElement.querySelector(".listing-cover-edges")).toBeNull();

    Object.defineProperty(cover, "naturalHeight", { configurable: true, value: 211 });
    fireEvent.load(cover);
    expect(cover).not.toHaveAttribute("srcset");
    expect(cover).toHaveAttribute("src", listing.image);
    expect(cover.parentElement.querySelector(".listing-cover-edges")).toBeNull();
  });

  it("tries the original before the branded fallback if a responsive photo fails", () => {
    render(
      <DirectoryListingCard listing={{ ...listing, coverPhotoSrcSet: "/small.jpg 375w" }} />,
      { wrapper: MemoryRouter },
    );
    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    fireEvent.error(cover);
    expect(cover).not.toHaveAttribute("srcset");
    expect(cover).toHaveAttribute("src", listing.image);
    fireEvent.error(cover);
    expect(screen.getByRole("img", { name: /Connect767 default cover/ })).toBeVisible();
  });

  it.each(["grid", "list", "recent"])("shows one membership check beside the %s name", (view) => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{ ...listing, badge: "Classified", paidClassified: true, verified: view === "list" }}
          view={view}
          compactRecent={view === "recent"}
        />
      </MemoryRouter>,
    );
    const badge = screen.getByRole("img", { name: /Active Classified membership/ });
    expect(badge.parentElement).toHaveTextContent(listing.title);
    expect(screen.queryByText("Classified")).toBeNull();
    expect(document.querySelectorAll(".ri-verified-badge-fill")).toHaveLength(1);
  });

  it.each(["Free", "Classified"])(
    "does not show a share icon on %s directory preview cards",
    (badge) => {
      render(
        <MemoryRouter>
          <DirectoryListingCard listing={{ ...listing, badge }} />
        </MemoryRouter>,
      );

      expect(screen.queryByRole("button", { name: "Share listing" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Save listing|Remove from saved/ })).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Island Bookkeeper/i })).toHaveAttribute(
        "href",
        "/listings/island-bookkeeper",
      );
    },
  );
});
