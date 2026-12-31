import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getListingDraft,
  reconcileListingDraft,
  reconcileListingDraftStep,
  mergeListingDrafts,
  restoreListingDraftForm,
  getListingDrafts,
  getListingAccountRecovery,
  getListingEditRecovery,
  removeListingAccountRecovery,
  removeListingDraft,
  removeListingEditRecovery,
  savedListingDrafts,
  saveListingDraft,
  saveListingAccountRecovery,
  saveListingEditRecovery,
} from "./listingDrafts";

const draftId = "12345678-1234-1234-1234-123456789abc";

describe("mobile-safe listing persistence", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal("indexedDB", undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("saves and restores text fields when IndexedDB is unavailable", async () => {
    await saveListingDraft("guest", draftId, {
      businessName: "Mobile Hair Studio",
      description: "Loc care and styling",
      location: "Houston, United States",
      password: "NeverStoreThis",
      bookingPayoutAccountNumber: "123456789",
    }, { step: 3, completed: 2 });

    const draft = await getListingDraft("guest", draftId);
    expect(draft.form).toMatchObject({
      businessName: "Mobile Hair Studio",
      description: "Loc care and styling",
      location: "Houston, United States",
    });
    expect(draft.form.password).toBeUndefined();
    expect(draft.form.bookingPayoutAccountNumber).toBeUndefined();
    expect((await getListingDrafts("guest"))[0]).toMatchObject({
      id: draftId,
      title: "Mobile Hair Studio",
      step: 3,
    });
  });

  it("keeps the latest profile edits through a mobile reload without storing sensitive fields", () => {
    expect(saveListingEditRecovery("slug:mobile-hair-studio", {
      businessName: "Updated Mobile Hair Studio",
      description: "Updated description",
      bookingPayoutRoutingNumber: "021000021",
    })).toBe(true);

    expect(getListingEditRecovery("slug:mobile-hair-studio").form).toEqual({
      businessName: "Updated Mobile Hair Studio",
      description: "Updated description",
    });

    removeListingEditRecovery("slug:mobile-hair-studio");
    expect(getListingEditRecovery("slug:mobile-hair-studio")).toBeNull();
  });

  it("recovers visible account fields and consent without persisting passwords", () => {
    expect(saveListingAccountRecovery(draftId, {
      name: "Mobile Owner",
      email: "owner@example.test",
      agree: true,
      password: "DoNotPersist123!",
      confirmPassword: "DoNotPersist123!",
    })).toBe(true);

    expect(getListingAccountRecovery(draftId).account).toEqual({
      name: "Mobile Owner",
      email: "owner@example.test",
      agree: true,
    });
    expect(sessionStorage.getItem(`c767-listing-account:${draftId}`)).not.toContain("DoNotPersist123!");

    removeListingAccountRecovery(draftId);
    expect(getListingAccountRecovery(draftId)).toBeNull();
  });

  it("removes both the IndexedDB-independent backup and draft listing", async () => {
    await saveListingDraft("guest", draftId, { businessName: "Temporary" }, { step: 2 });
    await removeListingDraft(draftId);
    expect(await getListingDraft("guest", draftId)).toBeNull();
    expect(await getListingDrafts("guest")).toEqual([]);
  });

  it("uses the CMS draft step when displaying resumable progress", () => {
    expect(savedListingDrafts([{
      id: 72,
      title: "Island Studio",
      draftStage: "details",
      draftStep: 4,
    }])).toEqual([expect.objectContaining({
      completed: 3,
      total: 4,
      remaining: ["Review & publish"],
    })]);
  });
  it("isolates two accounts sharing a local identifier including deletion", async () => {
    for (const owner of ["1", "2"]) await saveListingDraft(owner, draftId, { businessName: owner }, {});
    await removeListingDraft(draftId, "1");
    expect(await getListingDraft("1", draftId)).toBeNull();
    expect((await getListingDraft("2", draftId)).form.businessName).toBe("2");
    expect(await getListingDraft("guest", draftId)).toBeNull();
  });
  it("preserves the base and URL media without persisting secrets, reports missing bytes", async () => {
    const form = { businessName: "latest", galleryPreviews: ["https://a/1", "blob:test"], galleryAltByUrl: { "https://a/1": "First" },
      photoFile: new File(["data"], "cover.jpg"), galleryFiles: [new File(["x"], "a.png")], bookingPayoutBankCountry: "private",
      bookingMeetingUrl: "private", password: "private", bookingRateRules: [{ label: "test", secret: "private" }] };
    const result = await saveListingDraft("1", draftId, form, { baseForm: form, revision: 3, clientDraftId: draftId, token: "private" });
    expect(result.filesSaved).toBe(false);
    const record = await getListingDraft("1", draftId);
    expect(record.missingFiles).toEqual({ logo: false, cover: true, gallery: 1 });
    expect(record.progress.revision).toBe(3);
    expect(JSON.stringify(record)).not.toContain("private");
    expect(restoreListingDraftForm(record.form)).toMatchObject({ galleryPreviews: ["https://a/1"], galleryAltByUrl: { "https://a/1": "First" } });
  });
  it("reports quota failure when neither browser store works", async () => {
    const stub = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    try {
      await expect(saveListingDraft("1", draftId, { description: "new" }, {})).rejects.toThrow();
    } finally { stub.mockRestore(); }
  });
  it("merges independent changes while retaining ambiguous deletes and competing media", () => {
    const base = { businessName: "A", description: "old", website: "a", photoPreview: "https://a/old" };
    const local = { ...base, description: "local", website: "", photoPreview: "" };
    const remote = { ...base, businessName: "B", website: "b", photoPreview: "https://a/new" };
    const merged = reconcileListingDraft(base, local, remote);
    expect(merged.form).toMatchObject({ businessName: "B", description: "local", photoPreview: "" });
    expect(merged.conflicts.sort()).toEqual(["media", "website"]);
    const resolved = reconcileListingDraft(base, local, remote, { media: "remote", website: "local" });
    expect(resolved.form).toMatchObject({ photoPreview: "https://a/new", website: "" });
    expect(resolved.conflicts).toEqual([]);
    expect(reconcileListingDraft(null, local, remote).conflicts).toContain("businessName");
  });
  it("honors an account choice for missing legacy fields without writing invalid wizard defaults", () => {
    const local = {
      businessName: "Studio", website: "https://old.example.test",
      logoPosition: "top", logoZoom: 2, coverFit: "contain",
      bookingEnabled: true, bookingDurationMinutes: "60", bookingRateRules: [{ label: "Local" }],
      bookingMeetingUrl: "private local detail",
    };
    const remote = { businessName: "Studio" };
    const defaults = { logoPosition: "center", logoZoom: 1, coverFit: "smart", bookingDurationMinutes: "30" };
    const unresolved = reconcileListingDraft(null, local, remote, {}, defaults);
    expect(unresolved.conflicts.sort()).toEqual(["bookingEnabled", "media", "website"]);
    expect(unresolved.form).toEqual(local);
    const resolved = reconcileListingDraft(null, local, remote, {
      website: "remote", media: "remote", bookingEnabled: "remote",
    }, defaults);
    expect(resolved.conflicts).toEqual([]);
    expect(resolved.form).toMatchObject({
      website: "", logoPosition: "center", logoZoom: 1, coverFit: "smart",
      bookingEnabled: false, bookingDurationMinutes: "30", bookingRateRules: [],
      bookingMeetingUrl: "private local detail",
    });
    expect(reconcileListingDraft(null, local, remote, { website: "local", bookingEnabled: "local", media: "local" }, defaults).form).toEqual(local);
  });
  it("reconciles wizard navigation independently of the saved form", () => {
    expect(reconcileListingDraftStep(2, 2, 3)).toBe(3);
    expect(reconcileListingDraftStep(3, 2, 3)).toBe(2);
    expect(reconcileListingDraftStep(2, 3, 4)).toBe(4);
    expect(reconcileListingDraftStep(3, 2, 4)).toBe(4);
    expect(reconcileListingDraftStep(undefined, 2, 3)).toBe(3);
    expect(reconcileListingDraftStep(2, 3, 7)).toBe(3);
  });
  it("preserves the last acknowledged step separately from current progress on reload", async () => {
    await saveListingDraft("1", draftId, { businessName: "Studio" }, { step: 3, baseStep: 2, revision: 5 });
    expect((await getListingDraft("1", draftId)).progress).toMatchObject({ step: 3, baseStep: 2, revision: 5 });
  });
  it("deduplicates by canonical key or numeric ID, never title, and prefers payment over stale recovery", () => {
    const local = { id: draftId, title: "Same", syncStatus: "pending" };
    const listings = [{ id: 2, title: "Same", clientDraftId: draftId, draftStage: "details" },
      { id: 3, title: "Same", draftStage: "payment" }];
    expect(mergeListingDrafts([local, { ...local, id: "abc", savedListingId: 3 }], listings)).toMatchObject([
      { id: draftId, listingId: 2 }, { listingId: 3, stage: "payment" },
    ]);
  });
  it("retains a mobile edit after migration even when the clock has moved backwards", async () => {
    const owner = "12";
    localStorage.setItem("c767-listing-draft:" + draftId, JSON.stringify({
      id: draftId, owner, updatedAt: Date.now() + 600000, form: { businessName: "Old" }, progress: { savedListingId: 2 },
    }));
    const previous = await getListingDraft(owner, draftId);
    await saveListingDraft(owner, draftId, { businessName: "Edited" }, previous.progress);
    expect((await getListingDraft(owner, draftId)).form.businessName).toBe("Edited");
    expect(await getListingDrafts(owner)).toHaveLength(1);
  });
  it("takes the latest location as one field without silently combining cities and countries", () => {
    const base = { location: "Roseau, Dominica", locationArea: "Roseau", locationCountry: "Dominica" };
    const local = { ...base, locationArea: "Newtown", location: "Newtown, Dominica" };
    const remote = { ...base, locationCountry: "USA", location: "Roseau, USA" };
    expect(reconcileListingDraft(base, local, remote).conflicts).toEqual(["location"]);
    expect(reconcileListingDraft(base, local, remote, { location: "remote" }).form).toEqual(remote);
  });
});
