import { describe, expect, it } from "vitest";
import { listingSocialInputValue, normalizeListingSocialLink } from "./listingSocialLinks";

describe("listing social profile links", () => {
  it.each([
    ["instagram", "  @island.talent  ", "https://instagram.com/island.talent", "island.talent"],
    ["facebook", "IslandTalent", "https://facebook.com/IslandTalent", "IslandTalent"],
    ["youtube", "@créole", "https://youtube.com/@cr%C3%A9ole", "créole"],
    ["twitter", "@Island_Talent", "https://x.com/Island_Talent", "Island_Talent"],
  ])("normalizes a bare %s handle and displays only the editable handle", (platform, input, url, handle) => {
    expect(normalizeListingSocialLink(platform, input)).toBe(url);
    expect(normalizeListingSocialLink(platform, url)).toBe(url);
    expect(listingSocialInputValue(platform, url)).toBe(handle);
  });

  it.each([
    ["facebook", "facebook.com/profile.php?id=15", "https://facebook.com/profile.php?id=15"],
    ["youtube", "www.youtube.com/channel/UC123", "https://www.youtube.com/channel/UC123"],
    ["instagram", "//www.instagram.com/island.talent/", "https://www.instagram.com/island.talent/"],
    ["twitter", "http://twitter.com/IslandTalent", "http://twitter.com/IslandTalent"],
    ["twitter", "https://x.com/IslandTalent?lang=en", "https://x.com/IslandTalent?lang=en"],
  ])("keeps the complete saved link for a legacy or complex %s profile", (platform, input, url) => {
    expect(normalizeListingSocialLink(platform, input)).toBe(url);
    expect(normalizeListingSocialLink(platform, url)).toBe(url);
    expect(listingSocialInputValue(platform, url)).toBe(url);
  });

  it.each([
    "@",
    "island talent",
    "javascript:alert(1)",
    "ftp://instagram.com/islandtalent",
    "https:///instagram.com/islandtalent",
    "https://instagram.com",
    "https://instagram.com/island%zz",
    "https://instagram.com:8443/islandtalent",
    "https://instagram.com@not-instagram.example/islandtalent",
    "https://not-instagram.example@instagram.com/islandtalent",
    "instagram.com.not-instagram.example/islandtalent",
    "facebook.com/islandtalent",
  ])("rejects invalid Instagram input %s", (input) => {
    expect(normalizeListingSocialLink("instagram", input)).toBeNull();
  });

  it("preserves blank optional fields", () => {
    expect(normalizeListingSocialLink("instagram", " ")).toBe("");
    expect(listingSocialInputValue("instagram", "")).toBe("");
  });
});
