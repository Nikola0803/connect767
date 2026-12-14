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

describe("DirectoryListingCard", () => {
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

  it.each(["grid", "list"])("shows the full name and concise listing details in %s view", (view) => {
    const title = "Island Bookkeeper Accounting & Financial Management / Advisory";
    const description = "Accounting and bookkeeping support for small businesses.";
    render(
      <DirectoryListingCard
        view={view}
        listing={{ ...listing, title, description, yearsExperience: "15" }}
      />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByRole("heading", { name: title })).toBeVisible();
    expect(screen.getByText(listing.industryLabel)).toBeVisible();
    expect(screen.getByText(listing.price)).toBeVisible();
    expect(screen.getByText(listing.location)).toBeVisible();
    expect(screen.getByText("15 yrs’ experience")).toBeVisible();
    expect(screen.queryByText("Services")).not.toBeInTheDocument();
    expect(screen.queryByText(description)).not.toBeInTheDocument();
    expect(screen.queryByTestId("listing-highlights")).not.toBeInTheDocument();
  });

  it("uses the singular label for one year of experience", () => {
    render(<DirectoryListingCard listing={{ ...listing, yearsExperience: "1" }} />, { wrapper: MemoryRouter });

    expect(screen.getByText("1 yr experience")).toBeVisible();
  });

  it("looks up the industry by slug when the saved label is missing", () => {
    render(
      <DirectoryListingCard listing={{ ...listing, industryLabel: "", categorySlug: "other" }} />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByText("Accounting & Bookkeeping")).toBeVisible();
    expect(screen.queryByText("Other")).not.toBeInTheDocument();
  });

  it.each([
    ["services", "Services"],
    ["other", "Other"],
    ["", "Other"],
  ])("falls back to the parent category '%s' when no industry is known", (parentCategorySlug, label) => {
    render(
      <DirectoryListingCard
        listing={{ ...listing, industryLabel: "", industrySlug: "unknown-industry", categorySlug: "", parentCategorySlug }}
      />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByText(label)).toBeVisible();
    expect(screen.queryByText("Industry not specified")).not.toBeInTheDocument();
  });

  it.each(["grid", "list"])("shows a single free booking badge with its duration in %s view", (view) => {
    const { container } = render(
      <DirectoryListingCard
        view={view}
        listing={{ ...listing, bookingEnabled: true, bookingPriceCents: 0, bookingDurationMinutes: 15 }}
      />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByText("Free booking")).toBeVisible();
    expect(screen.getByText("15 min")).toBeVisible();
    expect(container.querySelectorAll(".ri-calendar-check-line")).toHaveLength(1);
  });

  it("omits empty booking and experience rows for listings without these details", () => {
    const { container } = render(
      <DirectoryListingCard listing={{ ...listing, bookingEnabled: false }} />,
      { wrapper: MemoryRouter },
    );

    expect(screen.queryByText(/experience|not provided|free booking/i)).not.toBeInTheDocument();
    expect(container.querySelector(".ri-calendar-check-line")).not.toBeInTheDocument();
    expect(screen.queryByTestId("listing-booking-row")).not.toBeInTheDocument();
    expect(screen.queryByTestId("listing-description-row")).not.toBeInTheDocument();
  });

  it("preserves prices and durations for paid consultations", () => {
    render(
      <DirectoryListingCard
        listing={{ ...listing, bookingEnabled: true, bookingType: "consultation", bookingPriceCents: 2500, bookingDurationMinutes: 45 }}
      />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByText("Book · $25 USD · 45 min")).toBeVisible();
    expect(screen.queryByText("Free booking")).not.toBeInTheDocument();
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
    expect(fallbackCover.closest(".aspect-\\[16\\/9\\]")).toBeInTheDocument();
    expect(fallbackCover.querySelector("img")).toHaveClass("object-cover", "listing-cover-media");
    expect(fallbackCover.querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining("Dominican-Talent-C-Logo.png"),
    );
    expect(fallbackCover.querySelector("img")).not.toHaveClass("object-contain");
    expect(document.querySelector('img[src=""]')).not.toBeInTheDocument();
  });

  it("shows the complete uploaded image over a soft edge-to-edge backdrop", () => {
    render(
      <MemoryRouter>
        <DirectoryListingCard listing={{ ...listing, coverFit: "contain" }} />
      </MemoryRouter>,
    );

    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    expect(cover).toHaveClass("object-contain", "listing-cover-media");
    expect(cover).not.toHaveClass("object-cover");
    expect(document.querySelectorAll('img[src="/bookkeeper.jpg"]')).toHaveLength(2);
    expect(document.querySelector('img[aria-hidden="true"]')).toHaveClass("blur-xl", "object-cover");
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
