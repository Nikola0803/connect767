const DATABASE = "c767-listing-drafts";
const STORE = "drafts";
const FALLBACK_PREFIX = "c767-listing-draft:";
const EDIT_RECOVERY_PREFIX = "c767-listing-edit:";
const ACCOUNT_RECOVERY_PREFIX = "c767-listing-account:";

const excludedFields = [
  "logoPreview", "photoPreview", "galleryPreviews",
  "account", "password", "confirmPassword", "accountPassword", "accountConfirmPassword",
  "bookingPayoutAccountName", "bookingPayoutAccountNumber", "bookingPayoutRoutingNumber",
  "bookingPayoutSwiftCode", "bookingPayoutDigitalAccount", "bookingPayoutBankName",
  "bookingMeetingUrl", "bookingMeetingInstructions", "bookingMeetingDetails",
];

let database;
const savedFiles = new WeakMap();
const pendingWrites = new Map();

function openDrafts() {
  if (!globalThis.indexedDB?.open) {
    return Promise.reject(new Error("IndexedDB is unavailable."));
  }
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

function storageValue(storage, key) {
  try {
    const value = storage?.getItem(key);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function browserStorage(name) {
  try {
    return globalThis[name];
  } catch {
    return null;
  }
}

function setStorageValue(storage, key, value) {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function removeStorageValue(storage, key) {
  try {
    storage?.removeItem(key);
  } catch {
    // Storage can be unavailable in private and embedded mobile browsers.
  }
}

function serializableDraftValues(form) {
  const values = { ...form };
  excludedFields.forEach((field) => delete values[field]);
  ["logoFile", "photoFile", "galleryFiles"].forEach((field) => delete values[field]);
  return values;
}

function fallbackKey(id) {
  return `${FALLBACK_PREFIX}${id}`;
}

function fallbackDraft(id) {
  return storageValue(browserStorage("localStorage"), fallbackKey(id));
}

function fallbackDrafts() {
  const storage = browserStorage("localStorage");
  if (!storage) return [];
  const drafts = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key?.startsWith(FALLBACK_PREFIX)) continue;
      const draft = storageValue(storage, key);
      if (draft?.id) drafts.push(draft);
    }
  } catch {
    return [];
  }
  return drafts;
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

function serializeFile(file) {
  if (!file) return null;
  if (!savedFiles.has(file)) {
    // Store bytes rather than asking IndexedDB to clone the browser's upload file.
    const encoded = file.arrayBuffer().then((bytes) => ({
      bytes, name: file.name, type: file.type, lastModified: file.lastModified,
    })).catch((error) => {
      savedFiles.delete(file);
      throw error;
    });
    savedFiles.set(file, encoded);
  }
  return savedFiles.get(file);
}

function queueWrite(id, write) {
  const previous = pendingWrites.get(id) || Promise.resolve();
  const next = previous.catch(() => {}).then(write);
  pendingWrites.set(id, next);
  const clear = () => {
    if (pendingWrites.get(id) === next) pendingWrites.delete(id);
  };
  next.then(clear, clear);
  return next;
}

export function saveListingDraft(owner, id, form, progress) {
  const values = serializableDraftValues(form);
  const updatedAt = Date.now();
  // Write the text fields synchronously first. iOS in-app browsers can suspend
  // a page before an IndexedDB transaction or File serialization completes.
  // This fallback intentionally excludes uploads and sensitive payout fields.
  const fallbackSaved = setStorageValue(browserStorage("localStorage"), fallbackKey(id), {
    id, owner, form: values, progress, updatedAt,
  });
  return queueWrite(id, async () => {
    try {
      const [logoFile, photoFile, galleryFiles] = await Promise.all([
        serializeFile(form.logoFile),
        serializeFile(form.photoFile),
        Promise.all((form.galleryFiles || []).map(serializeFile)),
      ]);
      return await draftOperation("readwrite", (store) => store.put({
        id, owner, form: { ...values, logoFile, photoFile, galleryFiles }, progress, updatedAt,
      }));
    } catch (error) {
      if (fallbackSaved) return fallbackDraft(id);
      throw error;
    }
  });
}

export function linkListingDraftToAccount(owner, id, savedListingId) {
  const withAccountId = (draft) => ({
    ...draft,
    progress: { ...draft.progress, savedListingId },
  });
  return queueWrite(id, async () => {
    const fallback = fallbackDraft(id);
    if (fallback?.owner === owner) {
      setStorageValue(browserStorage("localStorage"), fallbackKey(id), withAccountId(fallback));
    }
    await draftOperation("readwrite", (store) => {
      const request = store.get(id);
      request.onsuccess = () => {
        if (request.result?.owner === owner) store.put(withAccountId(request.result));
      };
      return request;
    }).catch(() => {
      // The localStorage copy still carries the ID if IndexedDB is unavailable.
    });
  });
}

export async function getListingDraft(owner, id) {
  if (!owner || !isListingDraftId(id)) return null;
  await pendingWrites.get(id)?.catch(() => {});
  const fallback = fallbackDraft(id);
  let draft = null;
  try {
    draft = await draftOperation("readonly", (store) => store.get(id));
  } catch {
    // Fall through to the synchronous mobile-safe backup.
  }
  const newest = !draft || (fallback?.updatedAt || 0) > (draft.updatedAt || 0) ? fallback : draft;
  return newest?.owner === owner ? newest : null;
}

export async function getListingDrafts(owner) {
  if (!owner) return [];
  let indexedDrafts = [];
  try {
    indexedDrafts = await draftOperation("readonly", (store) => store.index("owner").getAll(owner));
  } catch {
    // localStorage below remains available in browsers that block IndexedDB.
  }
  const merged = new Map();
  [...indexedDrafts, ...fallbackDrafts()].filter((draft) => draft.owner === owner).forEach((draft) => {
    const current = merged.get(draft.id);
    if (!current || (draft.updatedAt || 0) >= (current.updatedAt || 0)) merged.set(draft.id, draft);
  });
  return [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt).map(({ id, form, progress }) => ({
    id,
    title: form.businessName?.trim() || "Untitled listing",
    href: `/listings/submit?draft=${encodeURIComponent(id)}`,
    ...progress,
  }));
}

export function removeListingDraft(id) {
  removeStorageValue(browserStorage("localStorage"), fallbackKey(id));
  return queueWrite(id, async () => {
    try {
      return await draftOperation("readwrite", (store) => store.delete(id));
    } catch {
      return undefined;
    }
  });
}

export function saveListingEditRecovery(key, form) {
  if (!key) return false;
  return setStorageValue(browserStorage("sessionStorage"), `${EDIT_RECOVERY_PREFIX}${key}`, {
    form: serializableDraftValues(form),
    updatedAt: Date.now(),
  });
}

export function getListingEditRecovery(key) {
  if (!key) return null;
  return storageValue(browserStorage("sessionStorage"), `${EDIT_RECOVERY_PREFIX}${key}`);
}

export function removeListingEditRecovery(key) {
  if (key) removeStorageValue(browserStorage("sessionStorage"), `${EDIT_RECOVERY_PREFIX}${key}`);
}

export function saveListingAccountRecovery(id, account) {
  if (!id) return false;
  return setStorageValue(browserStorage("sessionStorage"), `${ACCOUNT_RECOVERY_PREFIX}${id}`, {
    account: {
      name: String(account?.name || ""),
      email: String(account?.email || ""),
      agree: Boolean(account?.agree),
    },
    updatedAt: Date.now(),
  });
}

export function getListingAccountRecovery(id) {
  if (!id) return null;
  return storageValue(browserStorage("sessionStorage"), `${ACCOUNT_RECOVERY_PREFIX}${id}`);
}

export function removeListingAccountRecovery(id) {
  if (id) removeStorageValue(browserStorage("sessionStorage"), `${ACCOUNT_RECOVERY_PREFIX}${id}`);
}

export function restoreListingDraftForm(form) {
  const restoreFile = (saved) => {
    if (saved instanceof Blob) return saved;
    return saved?.bytes instanceof ArrayBuffer ? new File([saved.bytes], saved.name, {
      type: saved.type, lastModified: saved.lastModified,
    }) : null;
  };
  const preview = (file) => file ? URL.createObjectURL(file) : "";
  const logoFile = restoreFile(form.logoFile);
  const photoFile = restoreFile(form.photoFile);
  const galleryFiles = (form.galleryFiles || []).map(restoreFile).filter(Boolean);
  return {
    ...form,
    logoFile,
    photoFile,
    galleryFiles,
    logoPreview: preview(logoFile),
    photoPreview: preview(photoFile),
    galleryPreviews: galleryFiles.map(preview),
  };
}

export function savedListingDrafts(listings = []) {
  return listings.filter((listing) => Boolean(listing.draftStage)).map((listing) => {
    const payment = listing.draftStage === "payment";
    const contact = listing.draftStage === "contact";
    const savedStep = Math.max(1, Math.min(4, Number(listing.draftStep) || (contact ? 3 : 1)));
    const remainingSteps = ["Choose a plan", "Listing details", "Contact & photos", "Review & publish"];
    return {
      id: `saved-${listing.id}`,
      listingId: listing.id,
      title: listing.title || "Untitled listing",
      href: `/listings/submit?savedDraft=${encodeURIComponent(listing.id)}`,
      completed: payment ? 4 : Math.max(0, savedStep - 1),
      total: payment ? 5 : 4,
      remaining: payment ? ["Classified payment"] : remainingSteps.slice(Math.max(0, savedStep - 1)),
    };
  });
}
