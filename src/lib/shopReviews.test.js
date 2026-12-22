import { afterEach, describe, expect, it, vi } from "vitest";
import { shopReviewPage, shopReviewSchema, syncShopProductSchema } from "./shopReviews";

const product = { id: 49, slug: "sample-shirt", title: "Sample Shirt", price: 25, image: "shirt.jpg" };
const review = { id: 1, rating: 4, author: "Sam", text: "Soft & comfortable.", date: "2026-05-07T12:00:00Z" };
const data = { ratingCount: 12, averageRating: 4.25, reviews: [review] };

function scriptFor(nodes) {
  const script = { textContent: JSON.stringify({ "@graph": nodes }) };
  vi.stubGlobal("document", { getElementById: (id) => id === "connect767-route-schema" ? script : null });
  return script;
}
afterEach(() => vi.unstubAllGlobals());

describe("Shop review structured data", () => {
  it("uses the published total across pages, with only public review fields", () => {
    const page = shopReviewPage({ ...data, reviews: [{ ...review, email: "a@example.test", orderId: 991 }] });
    expect(shopReviewSchema(page)).toEqual({
      aggregateRating: { "@type": "AggregateRating", ratingCount: 12, ratingValue: 4.25 },
      review: [{
        "@type": "Review", author: { "@type": "Person", name: "Sam" },
        reviewBody: review.text, datePublished: review.date, reviewRating: { "@type": "Rating", ratingValue: 4 },
      }],
    });
  });

  it("never adds a zero, missing or out-of-range average", () => {
    for (const invalid of [undefined, {}, { ratingCount: 0 }, { ratingCount: 1.1 }, { averageRating: 0 }, { averageRating: 6 }]) {
      expect(shopReviewSchema(shopReviewPage(invalid && Object.keys(invalid).length ? { ...data, ...invalid } : invalid))).toEqual({});
    }
  });

  it("withholds pending, malformed and private text while retaining a valid published aggregate", () => {
    const hidden = [{ status: "pending" }, { status: "spam" }, { text: "" }, { rating: 6 }, { author: "person@example.test" }, { text: "Call (767) 555-0180" }];
    const page = shopReviewPage({ ...data, reviews: hidden.map((entry) => ({ ...review, ...entry })) });
    expect(page.reviews).toEqual([]);
    expect(shopReviewSchema(page)).toEqual({ aggregateRating: { "@type": "AggregateRating", ratingCount: 12, ratingValue: 4.25 } });
  });

  it("updates the correct client-side product, then clears withdrawn ratings without affecting offers", () => {
    const other = { "@type": "Product", url: "https://connect767.com/shop/other", review: ["unrelated"] };
    const script = scriptFor([other, { "@type": "WebPage", url: "https://connect767.com/shop/sample-shirt" }]);
    const graph = () => JSON.parse(script.textContent)["@graph"];
    const text = "Good </script> & nice";
    syncShopProductSchema(product, shopReviewPage({ ...data, reviews: [{ ...review, text }] }));
    const rated = graph()[1];
    expect(rated["@type"]).toBe("Product");
    expect(rated).not.toHaveProperty("sku");
    expect(rated.review[0].reviewBody).toBe(text);
    expect(script.textContent).not.toContain("</script>");
    expect(rated.offers.price).toBe("25.00");
    syncShopProductSchema(product, shopReviewPage({ reviews: [], ratingCount: 0 }));
    const [untouched, unrated] = graph();
    expect(untouched).toEqual(other);
    expect(unrated).not.toHaveProperty("aggregateRating");
    expect(unrated).not.toHaveProperty("review");
    expect(unrated.offers).toEqual(rated.offers);
  });

  it("preserves the catalog identifiers and policy links when reviews refresh", () => {
    const node = {
      "@type": "Product", url: "https://connect767.com/shop/sample-shirt",
      sku: "sample-shirt-25", gtin: "00012345600012", brand: { "@type": "Brand", name: "Sample Apparel" },
      offers: { hasMerchantReturnPolicy: { "@id": "/help#returns" }, shippingDetails: { hasShippingService: { "@id": "/help#shipping" } } },
    };
    const script = scriptFor([node]);
    syncShopProductSchema(product, shopReviewPage(data));
    expect(JSON.parse(script.textContent)["@graph"][0]).toMatchObject({ ...node, aggregateRating: { ratingCount: 12 } });
  });
});
