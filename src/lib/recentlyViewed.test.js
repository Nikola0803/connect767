import { beforeEach, describe, expect, it } from "vitest";
import { getRecentlyViewed, rememberRecentlyViewed } from "./recentlyViewed";

describe("recently viewed discovery", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the latest unique listing or product first", () => {
    rememberRecentlyViewed({ type: "listing", slug: "one", title: "One" });
    rememberRecentlyViewed({ type: "product", slug: "shirt", title: "Shirt" });
    rememberRecentlyViewed({ type: "listing", slug: "one", title: "One updated" });
    expect(getRecentlyViewed()).toHaveLength(2);
    expect(getRecentlyViewed()[0]).toMatchObject({ slug: "one", title: "One updated" });
  });
});
