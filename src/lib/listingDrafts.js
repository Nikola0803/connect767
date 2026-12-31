const DATABASE = "c767-listing-drafts";
const STORE = "drafts";
const FALLBACK_PREFIX = "c767-listing-draft:";
const EDIT_RECOVERY_PREFIX = "c767-listing-edit:";
const ACCOUNT_RECOVERY_PREFIX = "c767-listing-account:";

const serverDraftTextFields = [
  "businessName", "category", "priceTier", "description", "tags", "amenities", "location", "locationArea", "locationCountry",
  "phone", "email", "website", "instagram", "facebook", "youtube", "twitter", "whatsapp",
  "education", "degreeType", "experienceLevel", "yearsExperience", "tier", "logoPosition",
  "logoZoom", "coverPosition", "coverZoom", "coverFit", "bookingType", "bookingRentalRateUnit",
  "bookingPriceUnit", "bookingDurationMinutes", "bookingMaxDurationMinutes", "bookingPrice",
];

const mediaFields = ["logoPreview", "photoPreview", "galleryPreviews", "galleryAltByUrl", "logoFile",
  "photoFile", "galleryFiles", "logoPosition", "logoZoom", "coverPosition", "coverZoom", "coverFit"];
const allowed = [...serverDraftTextFields, "sellProducts", "bookingEnabled", "bookingRateRules"];
const ruleFields = ["id", "label", "period", "startDate", "endDate", "priceCents"];
const scalar = (v) => ["string", "number", "boolean"].includes(typeof v);
const pick = (values, keys) => Object.fromEntries(keys.filter((k) => scalar(values?.[k])).map((k) => [k, values[k]]));
const remoteUrl = (url) => typeof url === "string" && /^https?:\/\//i.test(url);

export function safeDraftFields(form) {
  const values = pick(form, allowed);
  if (Array.isArray(form?.bookingRateRules)) {
    values.bookingRateRules = form.bookingRateRules.map((rule) => pick(rule, ruleFields));
  }
  return values;
}

export function draftGallery(form) {
  let upload = 0;
  const items = (form.galleryPreviews || []).map((url) => {
    const alt = typeof form.galleryAltByUrl?.[url] === "string" ? form.galleryAltByUrl[url] : "";
    return remoteUrl(url) ? { url, alt } : { upload: upload++, alt };
  });
  while (upload < (form.galleryFiles || []).length) items.push({ upload: upload++, alt: "" });
  return items;
}

function comparable(form, keys) {
  return JSON.stringify(keys.map((key) => {
    const value = form?.[key];
    if (key === "galleryPreviews") return draftGallery(form || {});
    if (key === "galleryAltByUrl") return null;
    if (key === "galleryFiles") return value?.length || 0;
    if (key === "bookingRateRules") return (value || []).map((rule) => ruleFields.map((k) => String(rule[k] ?? "")));
    if (key === "logoFile" || key === "photoFile") return Boolean(value);
    if (key === "bookingEnabled" || key === "sellProducts") return Boolean(value);
    return String(value ?? "");
  }));
}

// Never promote an unbased local snapshot to a newer revision. Treat interdependent
// fields as a unit, including every reference and transformation for the photos.
export function reconcileListingDraft(base, local, remote, choices = {}, defaults = {}) {
  const form = { ...local };
  const conflicts = [];
  const groups = { location: ["location", "locationArea", "locationCountry"], media: mediaFields, bookingEnabled: allowed.filter((k) => k.startsWith("booking")) };
  const grouped = new Set(Object.values(groups).flat());
  for (const key of allowed) if (!grouped.has(key)) groups[key] = [key];
  for (const [key, keys] of Object.entries(groups)) {
    const own = comparable(local, keys);
    const theirs = comparable(remote, keys);
    if (own === theirs || choices[key] === "local") continue;
    if (choices[key] !== "remote") {
      if (base && theirs === comparable(base, keys)) continue;
      if (!base || own !== comparable(base, keys)) {
        conflicts.push(key);
        continue;
      }
    }
    for (const field of keys) {
      if (Object.hasOwn(remote, field)) form[field] = remote[field];
      else if (field.endsWith("Files") || field === "galleryPreviews") form[field] = [];
      else if (field.endsWith("File")) form[field] = null;
      else if (field === "galleryAltByUrl") form[field] = {};
      // An omitted account field represents its default, not the value in
      // the local snapshot. In particular, honor an explicit account choice
      // even for migrated drafts without a common base. Use wizard defaults
      // for typed fields (e.g. zoom, cover fit and booking duration).
      else if (Object.hasOwn(local, field) || Object.hasOwn(base || {}, field)) {
        form[field] = Object.hasOwn(defaults, field) ? defaults[field]
          : field === "bookingRateRules" ? []
          : typeof local[field] === "boolean" ? false : "";
      }
    }
    if (key === "location" && !Object.hasOwn(remote, "locationArea") && !Object.hasOwn(remote, "locationCountry")) {
      delete form.locationArea;
      delete form.locationCountry;
    }
  }
  return { form, conflicts };
}

// Navigation is not a listing field. Preserve an independent local step
// change, prefer the account when the local step is unchanged/unknown, and
// choose the furthest reached step when both editors navigated independently.
// The wizard must still clamp the result to its actual completed fields.
export function reconcileListingDraftStep(base, local, remote) {
  const valid = (step) => Number.isInteger(step) && step >= 1 && step <= 4;
  if (!valid(remote)) return valid(local) ? local : 1;
  if (!valid(base) || !valid(local) || local === base) return remote;
  if (remote === base) return local;
  return Math.max(local, remote);
}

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
  const values = { ...safeDraftFields(form), ...pick(form, ["hideContactInfo"]) };
  for (const key of ["logoPreview", "photoPreview"]) {
    if (form[key] === "" || remoteUrl(form[key])) values[key] = form[key];
  }
  if (Array.isArray(form.galleryPreviews)) {
    const gallery = draftGallery(form).filter((item) => item.url);
    values.galleryPreviews = gallery.map((item) => item.url);
    values.galleryAltByUrl = Object.fromEntries(gallery.map((item) => [item.url, item.alt]));
  }
  return values;
}

function safeProgress(progress = {}) {
  const result = pick(progress, ["step", "completed", "total", "savedListingId", "revision", "operationId",
    "clientDraftId", "submittedContactId", "legacyAttempted", "syncStatus", "photosPending", "writeAttempted", "baseStep"]);
  if (Array.isArray(progress.remaining)) result.remaining = progress.remaining.filter((v) => typeof v === "string");
  if (progress.baseForm) result.baseForm = serializableDraftValues(progress.baseForm);
  return result;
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

const fileIds = new WeakMap();
function fileKey(file) {
  if (!file) return "";
  if (!fileIds.has(file)) fileIds.set(file, createListingDraftId());
  return fileIds.get(file);
}
function localKey(owner, id) {
  return owner === "guest" ? id : owner + ":" + id;
}
let localTime = 0;

export function saveListingDraft(owner, id, form, progress) {
  if (!owner || !isListingDraftId(id)) return Promise.reject(new Error("Missing recovery identity."));
  const key = localKey(owner, id);
  const gallery = form.galleryFiles || [];
  const files = { logo: fileKey(form.logoFile), cover: fileKey(form.photoFile), gallery: gallery.map(fileKey) };
  const missingFiles = { logo: !!files.logo, cover: !!files.cover, gallery: gallery.length };
  const hasFiles = !!(files.logo || files.cover || gallery.length);
  const values = serializableDraftValues(form);
  if (hasFiles) values.pendingGallery = draftGallery(form);
  // This timestamp only orders device backups. The CMS owns revision ordering.
  localTime = Math.max(Date.now(), localTime + 1, (fallbackDraft(key)?.updatedAt || 0) + 1);
  const draft = { id: key, draftId: id, owner, form: values, progress: safeProgress(progress),
    updatedAt: localTime, files, filesSaved: !hasFiles, missingFiles };
  const fallbackSaved = setStorageValue(browserStorage("localStorage"), fallbackKey(key), draft);
  return queueWrite(key, async () => {
    try {
      const [logoFile, photoFile, galleryFiles] = await Promise.all([
        serializeFile(form.logoFile), serializeFile(form.photoFile), Promise.all(gallery.map(serializeFile)),
      ]);
      await draftOperation("readwrite", (store) => store.put({
        ...draft, form: { ...values, logoFile, photoFile, galleryFiles }, filesSaved: true,
      }));
      return { filesSaved: true };
    } catch (error) {
      if (!fallbackSaved) throw error;
      return { filesSaved: !hasFiles };
    }
  });
}

export async function getListingDraft(owner, id) {
  if (!owner || !isListingDraftId(id)) return null;
  const key = localKey(owner, id);
  await pendingWrites.get(key)?.catch(() => {});
  const matches = (d) => d?.owner === owner && (d.draftId || d.id) === id;
  const copies = [fallbackDraft(key), fallbackDraft(id)].filter(matches);
  try {
    const indexed = await draftOperation("readonly", (store) => store.get(key));
    if (matches(indexed)) copies.unshift(indexed);
    if (key !== id && !indexed) {
      const legacy = await draftOperation("readonly", (store) => store.get(id));
      if (matches(legacy)) copies.unshift(legacy);
    }
  } catch {
    // A synchronous recovery copy may be all this browser supports.
  }
  const latest = copies.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (!latest) return null;
  // A restart with a changed device clock must not make the next recovery
  // snapshot look older than an IndexedDB-only or legacy copy.
  localTime = Math.max(localTime, Number(latest.updatedAt) || 0);
  const form = { ...latest.form };
  if (latest.files) {
    // Reuse bytes only for the exact same File, never by name or length.
    const saved = copies.find((copy) => copy.filesSaved && copy.files && copy.form.galleryFiles);
    const { logo, cover, gallery } = latest.files;
    const missingFiles = { logo: false, cover: false, gallery: 0 };
    if (logo && logo === saved?.files.logo) form.logoFile = saved.form.logoFile;
    if (cover && cover === saved?.files.cover) form.photoFile = saved.form.photoFile;
    missingFiles.logo = Boolean(logo && !form.logoFile);
    missingFiles.cover = Boolean(cover && !form.photoFile);
    form.galleryFiles = gallery.map((token) => saved?.form.galleryFiles[saved.files.gallery.indexOf(token)] || null);
    missingFiles.gallery = form.galleryFiles.filter((file) => !file).length;
    form.fileTokens = latest.files;
    return { ...latest, id, form, missingFiles, filesSaved: !Object.values(missingFiles).some(Boolean) };
  }
  return { ...latest, id, form };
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
    const id = draft.draftId || draft.id;
    if (isListingDraftId(id) && draft.updatedAt >= (merged.get(id)?.updatedAt || 0)) merged.set(id, draft);
  });
  return [...merged.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt).map(([id, { form, progress }]) => ({
    id, title: form.businessName?.trim() || "Untitled listing",
    href: `/listings/submit?draft=${encodeURIComponent(id)}`,
    ...safeProgress(progress),
  }));
}

export function removeListingDraft(id, owner = "guest") {
  if (!owner || !isListingDraftId(id)) return Promise.resolve();
  const key = localKey(owner, id);
  const keys = new Set([key, id]);
  for (const k of keys) {
    if (fallbackDraft(k)?.owner === owner) removeStorageValue(browserStorage("localStorage"), fallbackKey(k));
  }
  return queueWrite(key, async () => {
    for (const k of keys) {
      await draftOperation("readwrite", (store) => {
        const read = store.get(k);
        read.onsuccess = () => { if (read.result?.owner === owner) store.delete(k); };
        return read;
      }).catch(() => {});
    }
  });
}

export function saveListingEditRecovery(key, form) {
  if (!key) return false;
  return setStorageValue(browserStorage("sessionStorage"), `${EDIT_RECOVERY_PREFIX}${key}`, {
    form: safeDraftFields(form),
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
  const { fileTokens, pendingGallery, ...values } = form;
  const restore = (value, token) => {
    const file = restoreFile(value);
    if (file && token) fileIds.set(file, token);
    return file;
  };
  const logoFile = restore(form.logoFile, fileTokens?.logo);
  const photoFile = restore(form.photoFile, fileTokens?.cover);
  const files = (form.galleryFiles || []).map((file, i) => restore(file, fileTokens?.gallery?.[i]));
  const galleryAltByUrl = { ...form.galleryAltByUrl };
  const gallery = pendingGallery || draftGallery(form);
  const galleryPreviews = gallery.map((item) => {
    const url = item.url || preview(files[item.upload]);
    if (url) galleryAltByUrl[url] = item.alt || "";
    return url;
  }).filter(Boolean);
  return {
    ...values, logoFile, photoFile, galleryFiles: files.filter(Boolean), galleryAltByUrl,
    logoPreview: preview(logoFile) || form.logoPreview || "",
    photoPreview: preview(photoFile) || form.photoPreview || "",
    galleryPreviews,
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
      clientDraftId: listing.clientDraftId,
      stage: listing.draftStage,
      title: listing.title || "Untitled listing",
      href: `/listings/submit?savedDraft=${encodeURIComponent(listing.id)}`,
      completed: payment ? 4 : Math.max(0, savedStep - 1),
      total: payment ? 5 : 4,
      remaining: payment ? ["Classified payment"] : remainingSteps.slice(Math.max(0, savedStep - 1)),
    };
  });
}

export function mergeListingDrafts(local, listings) {
  const result = savedListingDrafts(listings);
  for (const draft of local) {
    const id = Number(draft.submittedContactId || draft.savedListingId);
    const key = draft.clientDraftId || draft.id;
    const matches = listings.filter((item) => id ? Number(item.id) === id : item.clientDraftId === key);
    // Multiple legacy posts with the same key need manual reconciliation.
    if (matches.length !== 1) {
      result.push(draft);
      continue;
    }
    const item = matches[0];
    if (item.draftStage !== "details") continue;
    const index = result.findIndex((d) => d.listingId === item.id);
    if (index >= 0 && draft.syncStatus !== "synced") result[index] = { ...draft, listingId: item.id };
  }
  return result;
}
