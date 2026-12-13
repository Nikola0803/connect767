import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getListingDraft,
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
});
