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

  it("shows the complete uploaded image over a soft edge-to-edge backdrop", () => {
    const coverPhotoSrcSet = "/bookkeeper.jpg 800w";
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={{ ...listing, coverFit: "contain", coverPhotoSrcSet }} />
      </MemoryRouter>,
    );

    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    const backdrop = document.querySelector('img[aria-hidden="true"]');
    expect(cover).toHaveClass("absolute", "object-contain", "listing-cover-media");
    expect(cover).not.toHaveClass("object-cover");
    expect(document.querySelectorAll('img[src="/bookkeeper.jpg"]')).toHaveLength(2);
    expect(backdrop).toHaveClass("absolute", "blur-sm", "object-cover", "listing-cover-media");
    expect(backdrop).toHaveAttribute("srcset", coverPhotoSrcSet);
    expect(backdrop).toHaveAttribute("sizes", cover.getAttribute("sizes"));
    expect(cover.parentElement.parentElement.querySelector(".bg-gradient-to-t")).toBeNull();
  });

  it("honors a new explicit owner-selected edge-to-edge crop", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={{ ...listing, coverFit: "cover" }} />
      </MemoryRouter>,
    );

    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    expect(cover).toHaveClass("object-cover", "listing-cover-media");
    expect(document.querySelectorAll('img[src="/bookkeeper.jpg"]')).toHaveLength(1);
  });

  it("uses Smart mode to fill a normal landscape photo", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={{ ...listing, coverFit: "smart" }} />
      </MemoryRouter>,
    );

    const initialCover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    Object.defineProperty(initialCover, "naturalWidth", { configurable: true, value: 1600 });
    Object.defineProperty(initialCover, "naturalHeight", { configurable: true, value: 1200 });
    fireEvent.load(initialCover);

    expect(screen.getByRole("img", { name: /Island Bookkeeper/ })).toHaveClass("object-cover");
    expect(document.querySelectorAll('img[src="/bookkeeper.jpg"]')).toHaveLength(1);
  });

  it("keeps the 4:3 crop when the browser rounds a responsive image but adapts to a wider file", () => {
    const photo = { ...listing, coverPhotoWidth: 1448, coverPhotoHeight: 1086 };
    render(<DirectoryListingCard listing={photo} />, { wrapper: MemoryRouter });
    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    Object.defineProperty(cover, "naturalWidth", { configurable: true, value: 375 });
    Object.defineProperty(cover, "naturalHeight", { configurable: true, value: 281 });
    fireEvent.load(cover);
    expect(cover).toHaveClass("object-cover");

    Object.defineProperty(cover, "naturalHeight", { configurable: true, value: 211 });
    fireEvent.load(cover);
    expect(cover).toHaveClass("object-contain");
  });

  it.each(["grid", "list"])("centers an older wide cover in the %s view without a shaded gap", (view) => {
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={listing} view={view} />
      </MemoryRouter>,
    );

    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    Object.defineProperty(cover, "naturalWidth", { configurable: true, value: 1600 });
    Object.defineProperty(cover, "naturalHeight", { configurable: true, value: 900 });
    fireEvent.load(cover);

    expect(cover).toHaveClass("object-contain", "listing-cover-media");
    expect(cover).toHaveStyle({ objectPosition: "center" });
    expect(cover.closest("article").querySelector(".bg-gradient-to-t")).toBeNull();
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
