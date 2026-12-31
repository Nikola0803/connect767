// Dependency-free regression checks for recovery logic. Run from the checkout:
// node --test scripts/test-listing-draft-reconciliation.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getListingDraft, getListingDrafts, mergeListingDrafts,
  reconcileListingDraft, reconcileListingDraftStep, removeListingDraft, saveListingDraft,
} from "../src/lib/listingDrafts.js";

const id = "12345678-1234-1234-1234-123456789abc";

test("an account choice clears a field omitted in a legacy snapshot", () => {
  const local = { businessName: "Studio", website: "https://local.example.test" };
  const remote = { businessName: "Studio" };
  const before = reconcileListingDraft(null, local, remote);
  assert.deepEqual(before.conflicts, ["website"]);
  assert.deepEqual(before.form, local);
  assert.equal(reconcileListingDraft(null, local, remote, { website: "remote" }).form.website, "");
  assert.equal(reconcileListingDraft(null, local, remote, { website: "local" }).form.website, local.website);
});

test("accepting omitted account media and booking fields resets to valid wizard defaults", () => {
  const local = {
    logoPosition: "top", logoZoom: 2, coverFit: "contain",
    bookingEnabled: true, bookingDurationMinutes: "60", bookingRateRules: [{ label: "Local" }],
    bookingMeetingUrl: "not a synchronized field",
  };
  const defaults = { logoPosition: "center", logoZoom: 1, coverFit: "smart", bookingDurationMinutes: "30" };
  const result = reconcileListingDraft(null, local, {}, { media: "remote", bookingEnabled: "remote" }, defaults);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.form.logoPosition, "center");
  assert.equal(result.form.logoZoom, 1);
  assert.equal(result.form.coverFit, "smart");
  assert.equal(result.form.bookingEnabled, false);
  assert.equal(result.form.bookingDurationMinutes, "30");
  assert.deepEqual(result.form.bookingRateRules, []);
  assert.equal(result.form.bookingMeetingUrl, local.bookingMeetingUrl);
});

test("ordinary independent edits still merge; competing edits are retained for review", () => {
  const base = { businessName: "Studio", description: "old", website: "old" };
  const local = { ...base, description: "local", website: "" };
  const remote = { ...base, businessName: "new", website: "server" };
  const result = reconcileListingDraft(base, local, remote);
  assert.deepEqual(result.conflicts, ["website"]);
  assert.deepEqual(result.form, { businessName: "new", description: "local", website: "" });
});

test("competing photo changes stay conflicted until the user chooses", () => {
  const base = { photoPreview: "https://media.example.test/old.png" };
  const local = { photoPreview: "", photoFile: null };
  const remote = { photoPreview: "https://media.example.test/new.png" };
  assert.deepEqual(reconcileListingDraft(base, local, remote).conflicts, ["media"]);
  assert.equal(reconcileListingDraft(base, local, remote, { media: "local" }).form.photoPreview, "");
  assert.equal(reconcileListingDraft(base, local, remote, { media: "remote" }).form.photoPreview, remote.photoPreview);
});

test("the newer account step wins when local navigation is unchanged", () => {
  assert.equal(reconcileListingDraftStep(2, 2, 3), 3);
  assert.equal(reconcileListingDraftStep(3, 3, 2), 2);
  assert.equal(reconcileListingDraftStep(undefined, 2, 3), 3);
});

test("independent local navigation survives while competing progress selects the furthest step", () => {
  assert.equal(reconcileListingDraftStep(3, 2, 3), 2);
  assert.equal(reconcileListingDraftStep(2, 3, 4), 4);
  assert.equal(reconcileListingDraftStep(3, 2, 4), 4);
  assert.equal(reconcileListingDraftStep(2, 3, 7), 3);
  assert.equal(reconcileListingDraftStep(undefined, NaN, undefined), 1);
});

test("offline recovery retains base and current steps separately, isolates owner data and omits secrets", async () => {
  class Storage {
    #values = new Map();
    get length() { return this.#values.size; }
    key(i) { return [...this.#values.keys()][i] ?? null; }
    getItem(key) { return this.#values.get(key) ?? null; }
    setItem(key, value) { this.#values.set(key, value); }
    removeItem(key) { this.#values.delete(key); }
  }
  Object.defineProperty(globalThis, "localStorage", { value: new Storage(), configurable: true });
  Object.defineProperty(globalThis, "indexedDB", { value: undefined, configurable: true });
  try {
    await saveListingDraft("1", id, { businessName: "One", password: "never retain" },
      { baseStep: 2, step: 3, revision: 4, token: "never retain" });
    await saveListingDraft("2", id, { businessName: "Two" }, { step: 1 });
    const one = await getListingDraft("1", id);
    assert.deepEqual(one.progress, { step: 3, revision: 4, baseStep: 2 });
    assert.equal(one.form.businessName, "One");
    assert.ok(!JSON.stringify(one).includes("never retain"));
    assert.equal((await getListingDraft("2", id)).form.businessName, "Two");
    assert.equal(await getListingDraft("guest", id), null);
    await removeListingDraft(id, "1");
    assert.equal(await getListingDraft("1", id), null);
    assert.equal((await getListingDrafts("2")).length, 1);
  } finally {
    delete globalThis.localStorage;
    delete globalThis.indexedDB;
  }
});

test("dashboard deduplicates canonical draft representations without merging separate listings", () => {
  const local = { id, clientDraftId: id, syncStatus: "pending", title: "Studio" };
  const listings = [
    { id: 8, title: "Studio", clientDraftId: id, draftStage: "details" },
    { id: 9, title: "Studio", draftStage: "details" },
  ];
  const result = mergeListingDrafts([local], listings);
  assert.equal(result.length, 2);
  assert.equal(result[0].listingId, 8);
  assert.equal(result[0].id, id);
  assert.equal(result[1].listingId, 9);
});
