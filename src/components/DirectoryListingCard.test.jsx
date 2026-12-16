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

describe("DirectoryListingCard parent category", () => {
  it("shows only Classified when the tier also includes featured placement", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{ ...listing, badge: "Classified", isFeatured: true }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Classified")).toBeInTheDocument();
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

  it("shows only the numeric experience value beneath Yrs. Exp.", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={{ ...listing, yearsExperience: "12" }} />
      </MemoryRouter>
    );

    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.queryByText("12 years")).not.toBeInTheDocument();
  });

  it("shows the parent category once and keeps industry in its dedicated field", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={listing} />
      </MemoryRouter>,
    );

    expect(screen.getByText("Services")).toBeInTheDocument();
    expect(screen.getByTestId("listing-category-industry")).toHaveTextContent("Services");
    expect(screen.getByTestId("listing-category-industry")).not.toHaveTextContent(
      "Accounting & Bookkeeping",
    );
    expect(screen.getByText("Accounting & Bookkeeping")).toBeInTheDocument();
    expect(screen.queryByText("Directory profile")).not.toBeInTheDocument();
  });

  it("uses a known industry's parent before stale legacy category data", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{
            ...listing,
            parentCategorySlug: "",
            categorySlug: "other",
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Services")).toBeInTheDocument();
  });

  it("uses Other only when no industry can be associated with a parent", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{
            ...listing,
            parentCategorySlug: "",
            categorySlug: "",
            industrySlug: "unknown-industry",
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Other")).toBeInTheDocument();
  });

  it("keeps Other when it is explicitly selected as the parent category", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard
          listing={{
            ...listing,
            parentCategorySlug: "other",
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Other")).toBeInTheDocument();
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

  it("reserves aligned content rows when optional card details are absent", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={{ ...listing, description: "", bookingEnabled: false }} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("listing-description-row")).toHaveClass("h-8");
    expect(screen.getByTestId("listing-highlights")).toHaveClass("min-h-[3.45rem]", "items-stretch");
    expect(screen.getByTestId("listing-booking-row")).toHaveClass("min-h-7");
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
    ["grid", "cover", 900, 1200],
    ["list", "smart", 900, 1200],
    ["list", "cover", 1600, 900],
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

  it("keeps promoted listing badges in front of the cover photo", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={{ ...listing, badge: "Classified" }} />
      </MemoryRouter>,
    );

    expect(screen.getByText("Classified").parentElement).toHaveClass("z-20");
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
