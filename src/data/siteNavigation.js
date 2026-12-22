import seoPages from "./seo-pages.json" with { type: "json" };

export { seoPages };

// Keep the generated homepage, visible Explore links and route metadata in sync.
export const primaryNavigation = [
  "/listings",
  "/listings/submit",
  "/shop",
  "/uniforms",
  "/community",
  "/about",
].map((href) => ({ href, label: seoPages[href].label }));
