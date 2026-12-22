import { render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import RouteSeo from "./RouteSeo";
import Footer from "./Footer";

function renderRoute(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RouteSeo />
    </MemoryRouter>,
  );
}

function description() {
  return document.head.querySelector('meta[name="description"]')?.getAttribute("content");
}

function canonical() {
  return document.head.querySelector('link[rel="canonical"]')?.getAttribute("href");
}

function robots() {
  return document.head.querySelector('meta[name="robots"]')?.getAttribute("content");
}

function schemaGraph() {
  return JSON.parse(document.head.querySelector("#connect767-route-schema")?.textContent || "{}")?.["@graph"] || [];
}

afterEach(() => {
  document.head.innerHTML = "";
});

describe("RouteSeo", () => {
  it("names the Community breadcrumb", () => {
    renderRoute("/community");
    const breadcrumb = schemaGraph().find((item) => item["@type"] === "BreadcrumbList");
    expect(breadcrumb.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Connect767", item: "https://connect767.com/" },
      { "@type": "ListItem", position: 2, name: "Community", item: "https://connect767.com/community" },
    ]);
  });

  it("keeps the homepage title when the generated website schema names the brand", () => {
    document.head.innerHTML = `<script id="connect767-route-schema" type="application/ld+json">${JSON.stringify({
      "@graph": [
        { "@type": "WebSite", url: "https://connect767.com/", name: "Connect767", description: "Site description" },
      ],
    })}</script>`;
    renderRoute("/");
    expect(document.title).toBe("Connect767 | Dominica’s Business Directory & Marketplace");
    expect(description()).toContain("Discover businesses, professionals, services and products in Dominica");
    expect(document.querySelector('meta[property="og:title"]')).toHaveAttribute("content", document.title);
    expect(canonical()).toBe("https://connect767.com/");
  });

  it("matches the homepage navigation metadata to the visible Explore links", () => {
    const expected = [
      ["Browse Directory", "/listings"],
      ["Add Your Business", "/listings/submit"],
      ["Shop", "/shop"],
      ["Custom Uniform Studio", "/uniforms"],
      ["Community", "/community"],
      ["About Connect767", "/about"],
    ];
    const { getByRole } = render(
      <MemoryRouter><RouteSeo /><Footer /></MemoryRouter>,
    );
    const links = within(getByRole("navigation", { name: "Explore" })).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual(expected);
    const navigation = schemaGraph().filter((item) => item["@type"] === "SiteNavigationElement");
    expect(navigation.map(({ name, url }) => [name, url])).toEqual(
      expected.map(([label, href]) => [label, `https://connect767.com${href}`]),
    );
  });

  it("uses distinct metadata for public site sections", async () => {
    const shop = renderRoute("/shop");
    await waitFor(() => expect(document.title).toBe("Shop | Connect767"));
    const shopDescription = description();
    shop.unmount();

    renderRoute("/uniforms");
    await waitFor(() => expect(document.title).toBe("Custom Uniform Studio | Connect767"));
    expect(description()).not.toBe(shopDescription);
    expect(canonical()).toBe("https://connect767.com/uniforms");
  });

  it("gives the listing signup page its own indexable search metadata", async () => {
    renderRoute("/listings/submit");
    await waitFor(() =>
      expect(document.title).toBe("Add Your Business | Connect767"),
    );
    expect(description()).toContain("Free and Classified listing plans");
    expect(canonical()).toBe("https://connect767.com/listings/submit");
    expect(robots()).toBe("index, follow, max-image-preview:large");
  });

  it("uses the correct title for the combined account and listing signup route", async () => {
    renderRoute("/auth/register");
    await waitFor(() =>
      expect(document.title).toBe("Create Your Account & Listing | Connect767"),
    );
    expect(description()).toContain("choose a listing plan");
    expect(robots()).toBe("noindex, nofollow");
  });

  it.each([
    ["/auth/login", "Sign In | Connect767"],
    ["/auth/forgot-password", "Reset Your Password | Connect767"],
    ["/auth/reset-password", "Choose a New Password | Connect767"],
    ["/checkout", "Secure Checkout | Connect767"],
    ["/checkout/thank-you", "Order Confirmation | Connect767"],
    ["/dashboard", "Account Dashboard | Connect767"],
    ["/messages", "Messages | Connect767"],
    ["/saved", "Saved Listings | Connect767"],
    ["/shop/customize", "Customize Your Product | Connect767"],
    ["/design-studio", "AI Clothing Design Studio | Connect767"],
    ["/listings/example/edit", "Edit Your Listing | Connect767"],
  ])("assigns valid private route %s a real page title", async (path, title) => {
    renderRoute(path);
    await waitFor(() => expect(document.title).toBe(title));
    expect(document.title).not.toContain("Page Not Found");
    expect(robots()).toBe("noindex, nofollow");
  });

  it("keeps private messaging and profile editing out of search results", async () => {
    const messages = renderRoute("/messages");
    await waitFor(() => expect(robots()).toBe("noindex, nofollow"));
    messages.unmount();

    renderRoute("/listings/example/edit");
    await waitFor(() => expect(robots()).toBe("noindex, nofollow"));
  });

  it("indexes real storefront routes with a self-referencing canonical", async () => {
    renderRoute("/listings/jmwa/shop");
    await waitFor(() => expect(document.title).toBe("Listing Storefront | Connect767"));
    expect(canonical()).toBe("https://connect767.com/listings/jmwa/shop");
    expect(robots()).toBe("index, follow, max-image-preview:large");
  });

  it("preserves generated CMS metadata while hydrating a dynamic route", async () => {
    document.head.innerHTML = `
      <link rel="canonical" href="https://connect767.com/listings/matrix-capital-group" />
      <script id="connect767-route-schema" type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "WebPage",
            url: "https://connect767.com/listings/matrix-capital-group",
            name: "Matrix Capital Group | Connect767 Directory",
            description: "Construction, finance and real estate services in Houston.",
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: [{ position: 2, name: "Matrix Capital Group" }],
          },
        ],
      })}</script>
    `;

    renderRoute("/listings/matrix-capital-group");
    await waitFor(() =>
      expect(document.title).toBe("Matrix Capital Group | Connect767 Directory"),
    );
    expect(description()).toBe("Construction, finance and real estate services in Houston.");
    expect(canonical()).toBe("https://connect767.com/listings/matrix-capital-group");
  });

  it("preserves generated Product offers and images during hydration", async () => {
    document.title = "Unisex Basketball Jerseys | Connect767 Shop";
    document.head.innerHTML += `
      <meta property="og:type" content="product" />
      <meta property="og:image" content="https://admin.connect767.com/product.jpg" />
      <link rel="canonical" href="https://connect767.com/shop/unisex-basketball-jerseys" />
      <script id="connect767-route-schema" type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Product",
            url: "https://connect767.com/shop/unisex-basketball-jerseys",
            name: "Unisex Basketball Jerseys",
            description: "Basketball jerseys available from Connect767.",
            image: ["https://admin.connect767.com/product.jpg"],
            sku: "1077",
            offers: { "@type": "Offer", price: "25.00", priceCurrency: "USD" },
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: [{ position: 2, name: "Unisex Basketball Jerseys" }],
          },
        ],
      })}</script>
    `;

    renderRoute("/shop/unisex-basketball-jerseys");
    await waitFor(() =>
      expect(document.title).toBe("Unisex Basketball Jerseys | Connect767 Shop"),
    );
    const product = schemaGraph().find((entry) => entry["@type"] === "Product");
    expect(product?.offers).toMatchObject({ price: "25.00", priceCurrency: "USD" });
    expect(product?.image).toEqual(["https://admin.connect767.com/product.jpg"]);
    expect(document.head.querySelector('meta[property="og:type"]')).toHaveAttribute("content", "product");
    expect(document.head.querySelector('meta[property="og:image"]')).toHaveAttribute(
      "content",
      "https://admin.connect767.com/product.jpg",
    );
  });

  it("marks unknown routes as not found and prevents indexing", async () => {
    renderRoute("/this-page-does-not-exist");
    await waitFor(() => expect(document.title).toBe("Page Not Found | Connect767"));
    expect(robots()).toBe("noindex, nofollow");
  });

  it("keeps filtered collection URLs out of the index while preserving their canonical page", async () => {
    renderRoute("/listings?category=fitness");
    await waitFor(() => expect(robots()).toBe("noindex, follow"));
    expect(canonical()).toBe("https://connect767.com/listings");
  });
});
