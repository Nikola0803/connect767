import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { CartProvider } from "../hooks/useCart";
import { describe, expect, it, vi } from "vitest";
import Header, { AccountAvatar } from "./Header";
import { NetworkContext } from "./network/useNetwork";

it("keeps five mobile destinations outside the blurred header and retains Saved in the menu", () => {
  localStorage.clear();
  render(<MemoryRouter initialEntries={["/listings"]}><CartProvider><Header /></CartProvider></MemoryRouter>);
  const bar = screen.getByRole("navigation", { name: "Mobile quick navigation" });
  expect(bar.closest("header")).toBeNull();
  expect(within(bar).getAllByRole("link").map(link => link.textContent.trim())).toEqual(["Home", "Directory", "Shop", "Community", "Account"]);
  expect(within(bar).getByRole("link", { name: "Account" })).toHaveAttribute("href", "/auth/login");
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const menu = screen.getByRole("navigation", { name: "Mobile menu" });
  for (const label of ["Directory", "Shop", "Community", "Custom Uniform Studio", "Blog", "Saved"]) expect(within(menu).getByRole("link", { name: label, exact: true })).toBeInTheDocument();
  expect(within(menu).getByRole("link", { name: "Custom Uniform Studio", exact: true })).toHaveAttribute("href", "/uniforms");
  const mainNavigation = screen.getByRole("navigation", { name: "Main navigation" });
  expect(within(mainNavigation).getByRole("link", { name: "Custom Uniform Studio", exact: true })).toHaveAttribute("href", "/uniforms");
  fireEvent.click(within(menu).getByRole("link", { name: "Shop", exact: true }));
  expect(screen.queryByRole("navigation", { name: "Mobile menu" })).not.toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: "Mobile quick navigation" })).toBeInTheDocument();
});

it("does not mark Shop active while the Ready-Made storefront is selected", () => {
  render(<MemoryRouter initialEntries={["/shop?category=ready-made-designs"]}><CartProvider><Header /></CartProvider></MemoryRouter>);
  const mainNavigation = screen.getByRole("navigation", { name: "Main navigation" });
  expect(within(mainNavigation).getByRole("link", { name: "Shop" })).not.toHaveClass("bg-primary-50");
  const quickNavigation = screen.getByRole("navigation", { name: "Mobile quick navigation" });
  expect(within(quickNavigation).getByRole("link", { name: "Shop" })).not.toHaveAttribute("aria-current");
});

it("unlocks page scrolling when the open navigation crosses into the desktop layout", () => {
  const desktop = new EventTarget();
  vi.stubGlobal("matchMedia", () => desktop);
  document.body.style.overflow = "auto";
  try {
    render(<MemoryRouter><CartProvider><Header /></CartProvider></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(document.body.style.overflow).toBe("hidden");
    act(() => desktop.dispatchEvent(Object.assign(new Event("change"), { matches: true })));
    expect(screen.queryByRole("navigation", { name: "Mobile menu" })).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("auto");
  } finally {
    document.body.style.overflow = "";
    vi.unstubAllGlobals();
  }
});

it("keeps Saved and Messages only in the signed-in profile menu on desktop", async () => {
  localStorage.setItem("c767_auth_token", "test-token");
  localStorage.setItem("c767_auth_user", JSON.stringify({
    email: "owner@example.com",
    profilePhoto: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
  }));

  render(<MemoryRouter><CartProvider><Header /></CartProvider></MemoryRouter>);

  const account = screen.getByRole("button", { name: "Account menu" });
  expect(account).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(account);
  await waitFor(() => {
    expect(screen.getAllByRole("link", { name: "Saved", exact: true })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "Messages", exact: true })).toHaveLength(1);
  });
  expect(screen.queryByRole("link", { name: "Saved listings" })).not.toBeInTheDocument();
  expect(account).toHaveAttribute("aria-expanded", "true");
  const saved = screen.getByRole("link", { name: "Saved", exact: true });
  saved.focus();
  fireEvent.keyDown(saved, { key: "Escape" });
  expect(account).toHaveFocus();
  expect(account).toHaveAttribute("aria-expanded", "false");

  localStorage.clear();
});

it("offers listing switching in both signed-in account menus", () => {
  localStorage.setItem("c767_auth_token", "test-token");
  localStorage.setItem("c767_auth_user", JSON.stringify({ email: "owner@example.test" }));
  const network = {
    available: true,
    authenticated: true,
    ready: true,
    profiles: [{ id: 42, title: "Roseau Studio", type: "personal" }],
    actorId: 0,
    enable: vi.fn(),
    setActorId: vi.fn(),
  };

  try {
    render(<MemoryRouter><CartProvider><NetworkContext.Provider value={network}><Header /></NetworkContext.Provider></CartProvider></MemoryRouter>);
    expect(network.enable).not.toHaveBeenCalled();
    expect(screen.queryByRole("combobox", { name: "Switch listing" })).not.toBeInTheDocument();

    const account = screen.getByRole("button", { name: "Account menu" });
    fireEvent.click(account);
    const desktopPicker = screen.getByRole("combobox", { name: "Switch listing" });
    expect(network.enable).toHaveBeenCalledOnce();
    expect(within(desktopPicker).getAllByRole("option").map((option) => option.textContent)).toEqual(["Private account", "Roseau Studio · Professional"]);
    fireEvent.change(desktopPicker, { target: { value: "42" } });
    expect(network.setActorId).toHaveBeenLastCalledWith("42");
    fireEvent.keyDown(desktopPicker, { key: "Escape" });
    expect(account).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const mobilePicker = within(screen.getByRole("navigation", { name: "Mobile menu" })).getByRole("combobox", { name: "Switch listing" });
    fireEvent.change(mobilePicker, { target: { value: "42" } });
    expect(network.setActorId).toHaveBeenCalledTimes(2);
  } finally {
    localStorage.clear();
  }
});

it("targets the selected listing for both edit shortcuts in the desktop and mobile account menus", () => {
  localStorage.setItem("c767_auth_token", "test-token");
  localStorage.setItem("c767_auth_user", JSON.stringify({ email: "owner@example.test" }));
  const network = {
    available: true,
    authenticated: true,
    ready: true,
    profiles: [
      { id: 41, title: "Castle Studio", slug: "castle-studio" },
      { id: 42, title: "Roseau Studio", slug: "roseau-studio" },
    ],
    actorId: 0,
    enable: vi.fn(),
  };
  const renderHeader = (actorId, profiles = network.profiles) => (
    <MemoryRouter initialEntries={["/dashboard"]}>
      <CartProvider>
        <NetworkContext.Provider value={{ ...network, actorId, profiles }}><Header /></NetworkContext.Provider>
      </CartProvider>
    </MemoryRouter>
  );

  try {
    const { rerender } = render(renderHeader(0));
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.queryByRole("link", { name: /Edit photos|Edit Listing/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My Bookings" })).toHaveAttribute("href", "/my-bookings");

    rerender(renderHeader(41));
    expect(screen.getByRole("link", { name: "Edit Listing for Castle Studio" })).toHaveAttribute("href", "/listings/castle-studio/edit?step=2");
    rerender(renderHeader(42));
    expect(screen.queryByRole("link", { name: "Edit Listing for Castle Studio" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit Listing for Roseau Studio" })).toHaveAttribute("href", "/listings/roseau-studio/edit?step=2");
    const desktopPhotos = screen.getByRole("link", { name: "Edit photos for Roseau Studio" });
    expect(desktopPhotos).toHaveAttribute("href", "/listings/roseau-studio/edit?quickEdit=photos&from=seller");
    expect(within(desktopPhotos).getByText("Roseau Studio")).toBeVisible();
    expect(screen.getByRole("link", { name: "My Bookings" })).toHaveAttribute("href", "/my-bookings");
    expect(screen.queryByRole("link", { name: "Booking settings" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Quick edits/)).not.toBeInTheDocument();
    fireEvent.keyDown(desktopPhotos, { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const mobile = within(screen.getByRole("navigation", { name: "Mobile menu" }));
    const mobilePhotos = mobile.getByRole("link", { name: "Edit photos for Roseau Studio" });
    expect(mobile.getByRole("link", { name: "Edit Listing for Roseau Studio" })).toHaveAttribute("href", "/listings/roseau-studio/edit?step=2");
    expect(mobilePhotos).toHaveAttribute("href", "/listings/roseau-studio/edit?quickEdit=photos&from=seller");
    expect(within(mobilePhotos).getByText("Roseau Studio")).toBeVisible();
    expect(mobile.getByRole("link", { name: "My Bookings" })).toHaveAttribute("href", "/my-bookings");
    expect(mobile.queryByRole("link", { name: "Booking settings" })).not.toBeInTheDocument();
    expect(mobile.queryByText(/Quick edits/)).not.toBeInTheDocument();

    rerender(renderHeader(0, []));
    expect(mobile.queryByRole("link", { name: /Edit photos|Edit Listing/ })).not.toBeInTheDocument();
    expect(mobile.getByRole("link", { name: "My Bookings" })).toBeInTheDocument();
  } finally {
    localStorage.clear();
  }
});

describe("AccountAvatar", () => {
  it("shows the signed-in user's saved profile photo with its crop", () => {
    render(
      <AccountAvatar
        email="owner@example.com"
        src="https://example.com/profile.jpg"
        position="25% 70%"
        zoom={1.3}
      />,
    );

    const image = screen.getByRole("img", { name: "Profile photo" });
    expect(image).toHaveAttribute("src", "https://example.com/profile.jpg");
    expect(image).toHaveStyle({
      objectPosition: "25% 70%",
      transform: "scale(1.3)",
      transformOrigin: "25% 70%",
    });
  });

  it("falls back to the email initial when the photo cannot load", () => {
    render(<AccountAvatar email="owner@example.com" src="https://example.com/missing.jpg" />);
    fireEvent.error(screen.getByRole("img", { name: "Profile photo" }));
    expect(screen.queryByRole("img", { name: "Profile photo" })).not.toBeInTheDocument();
    expect(screen.getByText("O")).toBeInTheDocument();
  });

  it("uses the listing cover when the profile photo is missing", () => {
    render(
      <AccountAvatar
        email="owner@example.com"
        fallbackSrc="https://example.com/cover.jpg"
        fallbackPosition="60% 35%"
        fallbackZoom={1.2}
      />,
    );
    const image = screen.getByRole("img", { name: "Profile photo" });
    expect(image).toHaveAttribute("src", "https://example.com/cover.jpg");
    expect(image).toHaveStyle({ objectPosition: "60% 35%", transform: "scale(1.2)" });
  });

  it("switches to the listing cover when the saved profile photo fails", () => {
    render(
      <AccountAvatar
        email="owner@example.com"
        src="https://example.com/missing.jpg"
        fallbackSrc="https://example.com/cover.jpg"
      />,
    );
    fireEvent.error(screen.getByRole("img", { name: "Profile photo" }));
    expect(screen.getByRole("img", { name: "Profile photo" })).toHaveAttribute("src", "https://example.com/cover.jpg");
  });
});
