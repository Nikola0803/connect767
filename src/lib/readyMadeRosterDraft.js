export const emptyRosterDraft = { roster: [], extras: {}, entry: null };

const LEGACY_ROSTER = "c767_ready_made_roster";
const LEGACY_EXTRAS = "c767_ready_made_extras";
const STORE = "checkout";
const memory = new Map();
let database;
let encryptionKey;
let lastOperation = Promise.resolve();

function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("c767-roster-drafts", 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Roster storage is blocked."));
    }).catch((error) => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

function writeRecord(db, label, value, removeGuest = false) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    if (value) store.put(value, label);
    else store.delete(label);
    if (removeGuest) store.delete("guest");
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

function readRecord(db, label) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(label);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function browserKey(db) {
  if (!encryptionKey) {
    encryptionKey = crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
      .then((candidate) => new Promise((resolve, reject) => {
        // Read and set the key within one transaction, so two new tabs cannot
        // generate drafts encrypted with different keys for the same browser.
        const transaction = db.transaction(STORE, "readwrite");
        const store = transaction.objectStore(STORE);
        const request = store.get("key");
        let key;
        request.onsuccess = () => {
          key = request.result || candidate;
          if (!request.result) store.add(key, "key");
        };
        transaction.oncomplete = () => resolve(key);
        transaction.onabort = () => reject(transaction.error);
      })).catch((error) => {
        encryptionKey = undefined;
        throw error;
      });
  }
  return encryptionKey;
}

function hasDraft(draft) {
  return Boolean(draft?.roster?.length || draft?.entry || Object.keys(draft?.extras || {}).length);
}

async function readDraft(db, scope) {
  const record = await readRecord(db, scope);
  if (!record) return emptyRosterDraft;
  const algorithm = { name: "AES-GCM", iv: record.iv, additionalData: new TextEncoder().encode(scope) };
  const contents = await crypto.subtle.decrypt(algorithm, await browserKey(db), record.data);
  return JSON.parse(new TextDecoder().decode(contents));
}

async function writeDraft(db, scope, draft, removeGuest = false) {
  if (!hasDraft(draft)) return writeRecord(db, scope, null);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const algorithm = { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(scope) };
  const data = await crypto.subtle.encrypt(algorithm, await browserKey(db), new TextEncoder().encode(JSON.stringify(draft)));
  return writeRecord(db, scope, { iv, data }, removeGuest);
}

function takeLegacyDraft() {
  try {
    const rosterJson = localStorage.getItem(LEGACY_ROSTER);
    const extrasJson = localStorage.getItem(LEGACY_EXTRAS);
    localStorage.removeItem(LEGACY_ROSTER);
    localStorage.removeItem(LEGACY_EXTRAS);
    const roster = JSON.parse(rosterJson || "[]");
    const extras = JSON.parse(extrasJson || "{}");
    return {
      roster: Array.isArray(roster) ? roster : [],
      extras: extras && typeof extras === "object" && !Array.isArray(extras) ? extras : {},
      entry: null,
    };
  } catch {
    return emptyRosterDraft;
  }
}

function queue(operation) {
  const result = lastOperation.then(operation);
  lastOperation = result.catch(() => {});
  return result;
}

export function loadReadyMadeRosterDraft(scope) {
  return queue(async () => {
    const legacy = takeLegacyDraft();
    let draft = memory.get(scope) || emptyRosterDraft;
    let guestDraft = scope === "guest" ? emptyRosterDraft : memory.get("guest") || emptyRosterDraft;
    try {
      const db = await openDatabase();
      await browserKey(db);
      if (!memory.has(scope)) draft = await readDraft(db, scope);
      if (scope !== "guest" && !memory.has("guest")) guestDraft = await readDraft(db, "guest");
      if (hasDraft(legacy) || hasDraft(guestDraft)) {
        draft = hasDraft(legacy) ? legacy : guestDraft;
        await writeDraft(db, scope, draft, hasDraft(guestDraft));
        if (scope !== "guest") memory.set("guest", emptyRosterDraft);
      }
      memory.set(scope, draft);
      return { draft, persistent: true };
    } catch {
      draft = hasDraft(legacy) ? legacy : hasDraft(guestDraft) ? guestDraft : draft;
      if (scope !== "guest") memory.set("guest", emptyRosterDraft);
      memory.set(scope, draft);
      return { draft, persistent: false };
    }
  });
}

export function saveReadyMadeRosterDraft(scope, draft) {
  return queue(async () => {
    memory.set(scope, draft);
    try {
      await writeDraft(await openDatabase(), scope, draft);
      return true;
    } catch {
      return false;
    }
  });
}
