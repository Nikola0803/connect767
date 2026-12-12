const DATABASE = "c767-listing-drafts";
const STORE = "drafts";

const excludedFields = [
  "logoPreview", "photoPreview", "galleryPreviews",
  "bookingPayoutAccountName", "bookingPayoutAccountNumber", "bookingPayoutRoutingNumber",
  "bookingPayoutSwiftCode", "bookingPayoutDigitalAccount", "bookingPayoutBankName",
  "bookingMeetingUrl", "bookingMeetingInstructions", "bookingMeetingDetails",
];

let database;

function openDrafts() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: "id" }).createIndex("owner", "owner");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Listing draft storage is busy."));
    }).catch((error) => {
      database = null;
      throw error;
    });
  }
  return database;
}

async function draftOperation(mode, operation) {
  const db = await openDrafts();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = operation(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || request.error || new Error("Listing draft could not be saved."));
  });
}

export function createListingDraftId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function isListingDraftId(value) {
  return typeof value === "string" && /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(value);
}

export function saveListingDraft(owner, id, form, progress) {
  const values = { ...form };
  excludedFields.forEach((field) => delete values[field]);
  return draftOperation("readwrite", (store) => store.put({
    id, owner, form: values, progress, updatedAt: Date.now(),
  }));
}

export async function getListingDraft(owner, id) {
  if (!owner || !isListingDraftId(id)) return null;
  const draft = await draftOperation("readonly", (store) => store.get(id));
  return draft?.owner === owner ? draft : null;
}

export async function getListingDrafts(owner) {
  if (!owner) return [];
  const drafts = await draftOperation("readonly", (store) => store.index("owner").getAll(owner));
  return drafts.sort((a, b) => b.updatedAt - a.updatedAt).map(({ id, form, progress }) => ({
    id,
    title: form.businessName?.trim() || "Untitled listing",
    href: `/listings/submit?draft=${encodeURIComponent(id)}`,
    ...progress,
  }));
}

export function removeListingDraft(id) {
  return draftOperation("readwrite", (store) => store.delete(id));
}

export function restoreListingDraftForm(form) {
  const preview = (file) => file instanceof Blob ? URL.createObjectURL(file) : "";
  return {
    ...form,
    logoPreview: preview(form.logoFile),
    photoPreview: preview(form.photoFile),
    galleryPreviews: (form.galleryFiles || []).map(preview),
  };
}

export function savedListingDrafts(listings = []) {
  return listings.filter((listing) => Boolean(listing.draftStage)).map((listing) => {
    const payment = listing.draftStage === "payment";
    const contact = listing.draftStage === "contact";
    return {
      id: `saved-${listing.id}`,
      listingId: listing.id,
      title: listing.title || "Untitled listing",
      href: `/listings/submit?savedDraft=${encodeURIComponent(listing.id)}`,
      completed: payment ? 4 : contact ? 2 : 0,
      total: payment ? 5 : 4,
      remaining: payment ? ["Classified payment"] : contact ? ["Contact & photos", "Review & publish"] : ["Review listing details", "Submit listing"],
    };
  });
}
