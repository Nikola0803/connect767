import { describe, expect, it } from "vitest";
import { DEFAULT_LISTING_SHARE_COVER } from "./listingCover.js";
import { listingShareMetadata, publicShareImageUrl, renderSocialMeta } from "./listingSocialMetadata.js";

const canonical = "https://connect767.com/listings/sample-design";

it("ignores old generator links while accepting public HTTPS images", () => {
  expect(publicShareImageUrl("https://readdy.ai/api/search-image?query=sample")).toBe("");
  expect(publicShareImageUrl("/uploads/cover.jpg", canonical)).toBe("https://connect767.com/uploads/cover.jpg");
});

describe("listing share metadata", () => {
  it("uses the uploaded cover and its dimensions in the initial share tags", () => {
    const listing = {
      title: { rendered: "Design &amp; Print" },
      acf: { description: "<p>Posters &amp; signs for local businesses.</p>" },
      featured_image: {
        url: "https://admin.connect767.com/wp-content/uploads/example.jpg",
        width: 1254,
        height: 1254,
      },
    };
    const tags = renderSocialMeta(listingShareMetadata(listing), canonical);

    expect(tags).toContain('property="og:title" content="Design &amp; Print | Connect767 Directory"');
    expect(tags).toContain('property="og:description" content="Posters &amp; signs for local businesses."');
    expect(tags).toContain('property="og:image" content="https://admin.connect767.com/wp-content/uploads/example.jpg"');
    expect(tags).toContain('property="og:image:width" content="1254"');
    expect(tags).toContain('property="og:image:height" content="1254"');
    expect(tags).toContain('name="twitter:card" content="summary_large_image"');
    expect(tags).toContain('name="twitter:image:alt" content="Design &amp; Print cover photo"');
  });

  it("uses the directory fallback when there is no public HTTPS cover", () => {
    const meta = listingShareMetadata({
      title: { rendered: "Sample Design" },
      meta: { description: "Print and marketing design." },
      featured_image: { url: "http://example.test/example.jpg" },
    });

    expect(meta).toMatchObject({
      description: "Print and marketing design.",
      image: DEFAULT_LISTING_SHARE_COVER.url,
      imageWidth: DEFAULT_LISTING_SHARE_COVER.width,
      imageHeight: DEFAULT_LISTING_SHARE_COVER.height,
      largeSocialImage: true,
    });
  });
});
