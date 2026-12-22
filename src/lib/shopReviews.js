// Use the same public, moderated snapshot for the product view and both
// forms of JSON-LD. Never infer ratings from fixture strings or listing reviews.
function publicText(value) {
  return typeof value === "string" && value.trim() && !/@|\d(?:[\s().+-]*\d){6}/.test(value);
}

export function shopReviewPage(data) {
  if (!data || !Array.isArray(data.reviews)) return null;
  const count = Number(data.ratingCount);
  const average = Number(data.averageRating);
  const rated = Number.isSafeInteger(count) && count > 0 && average >= 1 && average <= 5;
  return {
    reviewsOpen: data.reviewsOpen === true,
    loginRequired: data.loginRequired === true,
    totalPages: Number(data.totalPages) || 0,
    ratingCount: rated ? count : 0,
    averageRating: rated ? average : 0,
    reviews: data.reviews.filter((item) =>
      item && (!item.status || item.status === "approved")
      && publicText(item.author) && publicText(item.text)
      && Number.isInteger(item.rating) && item.rating >= 1 && item.rating <= 5
    ),
  };
}

export function shopReviewSchema(page) {
  if (!page?.ratingCount) return {};
  return {
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: page.averageRating,
      ratingCount: page.ratingCount,
    },
    ...(page.reviews.length && {
      review: page.reviews.map(({ author, rating, text, date }) => ({
        "@type": "Review",
        author: { "@type": "Person", name: author },
        reviewBody: text,
        reviewRating: { "@type": "Rating", ratingValue: rating },
        datePublished: date || undefined,
      })),
    }),
  };
}

// Hydration can start from a generated Product, or from RouteSeo's generic
// WebPage on a client-side transition. Update only the matching page node.
export function syncShopProductSchema(product, page) {
  const script = document.getElementById("connect767-route-schema");
  if (!script || !product.slug) return;
  let data;
  try { data = JSON.parse(script.textContent); } catch { return; }
  const node = data?.["@graph"]?.find((item) =>
    ["Product", "WebPage"].includes(item["@type"]) && item.url?.endsWith("/shop/" + product.slug)
  );
  if (!node) return;
  delete node.aggregateRating;
  delete node.review;
  if (product.image && Number.isFinite(product.price) && product.price > 0) {
    node["@type"] = "Product";
    node.name = product.title;
    node.image = product.gallery?.length ? product.gallery.slice(0, 10).map((photo) => photo.src) : [product.image];
    node.offers = {
      ...node.offers, "@type": "Offer", url: node.url, priceCurrency: "USD",
      price: product.price.toFixed(2),
      availability: "https://schema.org/" + (product.stockStatus === "onbackorder"
        ? "BackOrder" : product.inStock === false ? "OutOfStock" : "InStock"),
    };
    Object.assign(node, shopReviewSchema(page));
  }
  script.textContent = JSON.stringify(data).replaceAll("<", "\\u003c");
}
