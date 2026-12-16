import { useCallback, useEffect, useRef, useState } from "react";
import {
  lookupServerListingDraft,
  resumeSavedListingDraft,
  saveServerListingDraft,
} from "../data/repository";
import { getStoredToken, getStoredUser } from "../lib/apiClient";
import { isLiveApi } from "../lib/config";
import {
  createListingDraftId,
  draftGallery,
  isListingDraftId,
  reconcileListingDraft,
  removeListingAccountRecovery,
  removeListingDraft,
  saveListingDraft,
} from "../lib/listingDrafts";

const retryDelays = [1500, 4000, 10000];
const retryable = (error) => error instanceof TypeError || [408, 425, 429, 500, 502, 503, 504].includes(error?.status);
const invalid = () => new Error("The account draft could not be verified. Please reload your draft.");
const wasCancelled = () => new DOMException("Draft editor changed.", "AbortError");
const hasUploads = (form) => Boolean(form.logoFile || form.photoFile || form.galleryFiles?.length);

function pendingPhotos(form, base) {
  return hasUploads(form) || Boolean(base && (
    (form.logoPreview || "") !== (base.logoPreview || "") ||
    (form.photoPreview || "") !== (base.photoPreview || "") ||
    JSON.stringify(draftGallery(form)) !== JSON.stringify(draftGallery(base))
  ));
}

function validSnapshot(remote, meta) {
  return remote?.stage === "details" && remote.status === "draft" &&
    Number.isSafeInteger(remote.id) && remote.id > 0 &&
    (!meta.savedListingId || remote.id === Number(meta.savedListingId)) &&
    isListingDraftId(remote.clientDraftId) && remote.clientDraftId === meta.clientDraftId &&
    Number.isSafeInteger(remote.revision) && remote.revision > 0 &&
    remote.form && typeof remote.form === "object" && !Array.isArray(remote.form) &&
    typeof remote.form.businessName === "string" && typeof remote.form.description === "string" &&
    (!remote.form.galleryPreviews || Array.isArray(remote.form.galleryPreviews));
}

function withConfirmedPhotos(form, remote) {
  const validUrl = (url) => typeof url === "string" && /^https?:\/\//i.test(url);
  if ((form.logoFile && !validUrl(remote.logoPreview)) ||
      (form.photoFile && !validUrl(remote.photoPreview)) ||
      (form.galleryPreviews?.length || 0) !== (remote.galleryPreviews?.length || 0) ||
      remote.galleryPreviews?.some((url) => !validUrl(url))) throw invalid();
  return { ...form, ...remote, logoFile: null, photoFile: null, galleryFiles: [] };
}

function acknowledged(remote) {
  return {
    savedListingId: remote.id,
    revision: remote.revision,
    baseForm: remote.form,
    clientDraftId: remote.clientDraftId,
    writeAttempted: true,
  };
}

// Keep the same browser's recovery slot single-writer, even offline. Other
// devices and browsers always rely on the CMS revision comparison.
export function useDraftEditorLock(owner, id) {
  const key = owner && id ? "c767:listing:" + owner + ":" + id : "";
  const [lease, setLease] = useState({});
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    const release = () => controller.abort();
    const restored = (event) => { if (event.persisted) window.location.reload(); };
    const acquire = async () => {
      try {
        if (navigator.locks?.request) {
          const acquired = await navigator.locks.request(key, { ifAvailable: true }, (lock) => {
            if (!lock || signal.aborted) return false;
            setLease({ key, state: "active" });
            return new Promise((resolve) => signal.addEventListener("abort", () => resolve(true), { once: true }));
          });
          if (acquired || signal.aborted) return;
          setLease({ key, state: "blocked" });
          // Re-read recovery data after the previous editor releases its
          // lease. In particular, never reuse a pre-lock server snapshot.
          await navigator.locks.request(key, { signal }, () => {
            if (!signal.aborted) window.location.reload();
          });
          return;
        }
      } catch {
        // Restricted web views can expose the API but disallow acquiring a lock.
      }
      if (!signal.aborted) setLease({ key, state: "active" });
    };
    // Strict Mode replays this effect on mount. Let cleanup cancel the first
    // request before it can compete with this tab's own editor for the lock.
    queueMicrotask(() => {
      if (!signal.aborted) void acquire();
    });
    window.addEventListener("pagehide", release);
    window.addEventListener("pageshow", restored);
    return () => {
      release();
      window.removeEventListener("pagehide", release);
      window.removeEventListener("pageshow", restored);
    };
  }, [key]);
  return !key ? "active" : lease.key === key ? lease.state : "loading";
}

// One instance belongs to one keyed editor only. Queuing is for local ordering.
// WordPress owns both the canonical ID and the revision comparison.
export function useListingDraftSync({
  owner, localId, enabled, form, step, progress, setForm, normalize, busy, finished,
}) {
  const [device, setDevice] = useState("saving");
  const [account, setAccount] = useState("");
  const [conflict, setConflict] = useState(null);
  const [contactId, setContactId] = useState(null);
  const [missing, setMissing] = useState(null);
  const [online, setOnline] = useState(navigator.onLine !== false);
  const [wake, setWake] = useState(0);
  const [session] = useState(() => ({
    owner, token: getStoredToken(), meta: { clientDraftId: localId, revision: 0 },
    needsLookup: true, queue: Promise.resolve(), serial: 0, retries: 0,
  }));
  const member = owner !== "guest" && isLiveApi;
  const latest = useRef();
  latest.current = { form, step, progress, localId };
  const isActive = useCallback(() => (
    session.controller && !session.controller.signal.aborted &&
    session.token === getStoredToken() &&
    (!isLiveApi || (session.token ? String(getStoredUser()?.id) === session.owner : session.owner === "guest"))
  ), [session]);

  useEffect(() => {
    const controller = new AbortController();
    session.controller = controller;
    const validate = () => {
      if (!isActive()) controller.abort();
    };
    const connected = () => {
      if (!isActive()) return;
      session.needsLookup = true;
      setOnline(true);
      setWake((value) => value + 1);
    };
    const offline = () => {
      session.needsLookup = true;
      setOnline(false);
    };
    window.addEventListener("storage", validate);
    window.addEventListener("c767-auth-changed", validate);
    window.addEventListener("online", connected);
    window.addEventListener("offline", offline);
    return () => {
      controller.abort();
      window.removeEventListener("storage", validate);
      window.removeEventListener("c767-auth-changed", validate);
      window.removeEventListener("online", connected);
      window.removeEventListener("offline", offline);
    };
  }, [session, isActive]);

  const restore = useCallback((draft, remote) => {
    const meta = remote ? acknowledged(remote) : draft.progress || {};
    session.meta = { ...meta, clientDraftId: meta.clientDraftId || draft.id };
    session.migratingGuest = draft?.owner === "guest" && session.owner !== "guest";
    session.blocked = Boolean(meta.legacyAttempted);
    setContactId(meta.submittedContactId || null);
    session.resumeUpload = meta.operationId && ["uploading", "upload-failed"].includes(meta.syncStatus);
    session.needsLookup = !remote;
    session.clean = Boolean(remote || (meta.revision && meta.syncStatus === "synced"));
    if (draft?.filesSaved === false) {
      setMissing(draft.missingFiles || {});
      session.missing = true;
      setDevice("photos");
    }
  }, [session]);

  const persist = useCallback(async (status) => {
    if (!isActive() || finished.current || session.missing) return false;
    const snapshot = latest.current;
    const serial = ++session.serial;
    const meta = session.meta;
    try {
      const result = await saveListingDraft(owner, snapshot.localId, snapshot.form, {
        ...meta, ...snapshot.progress,
        photosPending: pendingPhotos(snapshot.form, meta.baseForm),
        syncStatus: session.upload === snapshot.form
          ? (status === "failed" ? "upload-failed" : "uploading") : status,
      });
      const complete = result?.filesSaved !== false;
      if (complete && session.migratingGuest && isActive() && serial === session.serial) {
        session.migratingGuest = false;
        removeListingAccountRecovery(snapshot.localId);
        removeListingDraft(snapshot.localId, "guest").catch(() => {});
      }
      if (isActive() && serial === session.serial && !finished.current) setDevice(complete ? "saved" : "photos");
      return complete;
    } catch {
      if (isActive() && serial === session.serial && !finished.current) setDevice("error");
      return false;
    }
  }, [finished, isActive, owner, session]);

  const reconcile = useCallback((remote, choices = {}) => {
    if (!isActive() || !validSnapshot(remote, session.meta) || remote.revision < session.meta.revision) {
      throw invalid();
    }
    const local = latest.current.form;
    const clean = session.syncedForm === local && !pendingPhotos(local, session.meta.baseForm);
    const result = reconcileListingDraft(clean ? local : session.meta.baseForm || null, local, remote.form, choices);
    if (result.conflicts.length) {
      session.conflict = remote;
      setConflict({ remote, keys: result.conflicts });
      setAccount("conflict");
      void persist("conflict");
      return;
    }
    session.conflict = null;
    session.upload = null;
    session.meta = acknowledged(remote);
    session.needsLookup = false;
    session.retries = 0;
    session.blocked = false;
    setConflict(null);
    const merged = normalize(result.form);
    if (clean) {
      session.syncedForm = merged;
      session.syncedStep = latest.current.step;
    }
    setAccount(clean ? "saved" : "merged");
    setForm(merged);
  }, [isActive, normalize, persist, session, setForm]);

  const captureConflict = useCallback((error) => {
    if (!isActive() || error?.status !== 409) return false;
    const current = error.payload?.data?.current;
    if (!validSnapshot(current, session.meta) || current.revision <= session.meta.revision) return false;
    reconcile(current);
    return true;
  }, [isActive, reconcile, session]);

  // A pre-revision CMS creates a listing and then saves booking settings.
  // Retain that specific ID across a failure of the second request. An
  // ambiguous creation response requires checking the dashboard first.
  const recordLegacy = useCallback((id, attempted = true) => {
    if (!isActive() || finished.current) return;
    session.meta = {
      ...session.meta, legacyAttempted: attempted,
      ...(id ? { submittedContactId: id, savedListingId: id } : {}),
    };
    session.blocked = attempted;
    if (id) setContactId(id);
    setAccount("failed");
    void persist("pending");
  }, [finished, isActive, persist, session]);

  const sync = useCallback((mode) => {
    const snapshot = latest.current;
    const { controller } = session;
    const signal = controller.signal;
    const guard = () => {
      if (signal.aborted || !isActive() || finished.current || snapshot.localId !== latest.current.localId) throw wasCancelled();
    };
    const current = () => snapshot.form === latest.current.form && snapshot.step === latest.current.step;
    const write = async () => {
      guard();
      if (!current() || session.conflict || session.missing || (mode === "auto" && busy.current)) return null;
      if (!member) return {};
      setAccount("saving");
      let meta = session.meta;
      try {
        if (meta.legacyAttempted) {
          if (mode === "submit" && meta.submittedContactId) {
            setAccount("failed");
            return meta;
          }
          throw new Error("Check unfinished listings in your dashboard before trying again. Your previous submission could not be confirmed.");
        }
        if (session.needsLookup) {
          const remote = meta.savedListingId
            ? await resumeSavedListingDraft(meta.savedListingId, { signal })
            : await lookupServerListingDraft(meta.clientDraftId, { signal });
          guard();
          if (remote) {
            // Old local drafts may know the post ID but predate canonical IDs.
            if (!meta.revision && meta.savedListingId && remote.id === Number(meta.savedListingId)
              && isListingDraftId(remote.clientDraftId)) meta.clientDraftId = remote.clientDraftId;
            if (!validSnapshot(remote, meta) || remote.revision < meta.revision) throw invalid();
            // The CMS may have committed all files even though the browser
            // never received the response. Only acknowledge the same operation
            // and unchanged upload snapshot, never a newer set of local files.
            if (session.upload === latest.current.form && meta.operationId &&
                remote.operationId === meta.operationId && remote.revision === (meta.revision || 0) + 1) {
              const synced = withConfirmedPhotos(session.upload, remote.form);
              session.meta = acknowledged(remote);
              session.upload = null;
              session.needsLookup = false;
              session.syncedForm = synced;
              session.syncedStep = remote.step;
              latest.current = { ...latest.current, form: synced };
              setForm(synced);
              setAccount("saved");
              await persist("synced");
              guard();
              return mode === "exit" ? session.meta : null;
            }
            if (remote.revision !== meta.revision || !meta.baseForm) {
              reconcile(remote);
              return null;
            }
          } else if (meta.savedListingId || meta.revision) throw invalid();
          session.needsLookup = false;
        }
        if (!current()) return null;
        if (session.syncedForm === snapshot.form && session.syncedStep === snapshot.step && meta.revision && mode !== "exit") {
          setAccount(pendingPhotos(snapshot.form, meta.baseForm) ? "pending" : "saved");
          return meta;
        }
        const includeUploads = mode === "exit";
        const operationId = createListingDraftId();
        session.upload = includeUploads ? snapshot.form : null;
        meta = session.meta = { ...meta, writeAttempted: true, operationId };
        // Record an uncertain write before sending it. A later route outage
        // must not convert a lost response into a second listing.
        void persist("saving");
        guard();
        const remote = await saveServerListingDraft({
          clientDraftId: meta.clientDraftId, listingId: meta.savedListingId,
          baseRevision: meta.revision || 0, baseForm: meta.baseForm,
          operationId, form: snapshot.form, step: snapshot.step, includeUploads, signal,
        });
        guard();
        if (!validSnapshot(remote, meta) || remote.revision !== (meta.revision || 0) + 1 ||
          remote.operationId !== operationId) throw invalid();
        const confirmed = includeUploads ? withConfirmedPhotos(snapshot.form, remote.form) : null;
        const ack = acknowledged(remote);
        session.meta = ack;
        session.upload = null;
        session.retries = 0;
        session.needsLookup = false;
        if (!current()) {
          void persist("pending");
          return null;
        }
        const pending = !includeUploads && pendingPhotos(snapshot.form, ack.baseForm);
        session.syncedStep = snapshot.step;
        if (includeUploads) {
          // Replace file objects only after the server acknowledged this exact
          // media batch. Retain sensitive, in-memory-only fields in the editor.
          latest.current = { ...snapshot, form: confirmed };
          session.syncedForm = confirmed;
          setForm(confirmed);
        } else session.syncedForm = snapshot.form;
        setAccount(pending ? "pending" : "saved");
        await persist(pending ? "photos" : "synced");
        guard();
        return session.syncedForm === latest.current.form && snapshot.step === latest.current.step ? ack : null;
      } catch (error) {
        guard();
        session.needsLookup = true;
        if (captureConflict(error)) return null;
        const unsupported = error.status === 404 && error.payload?.code === "rest_no_route";
        if (mode === "submit" && unsupported && !meta.savedListingId && !meta.writeAttempted) {
          return { clientDraftId: meta.clientDraftId, legacy: true };
        }
        if (!retryable(error)) {
          session.blocked = true;
          session.correctable = [400, 413, 422].includes(error.status);
        }
        setAccount("failed");
        void persist("failed");
        throw error;
      }
    };
    const next = session.queue.then(write);
    session.queue = next.catch(() => {});
    return next;
  }, [busy, captureConflict, finished, isActive, member, persist, reconcile, session, setForm]);

  useEffect(() => {
    if (!enabled || !isActive() || finished.current || session.missing || busy.current) return;
    if (session.resumeUpload) {
      session.upload = form;
      session.resumeUpload = false;
    }
    if (session.clean) {
      session.syncedForm = form;
      session.syncedStep = step;
      session.clean = false;
      if (!session.needsLookup) setAccount("saved");
    }
    if (session.lastForm !== form) {
      session.retries = 0;
      if (session.correctable) session.blocked = false;
      session.lastForm = form;
    }
    const clean = session.syncedForm === form && session.syncedStep === step;
    const pending = pendingPhotos(form, session.meta.baseForm);
    const status = session.conflict ? "conflict" : clean ? (pending ? "photos" : "synced") : "pending";
    setDevice("saving");
    void persist(status);
    if (!member || session.conflict) return;
    if (session.blocked) {
      setAccount("failed");
      return;
    }
    if (!clean) setAccount((value) => value === "merged" ? value : "");
    if (!online || (clean && !session.needsLookup)) return;
    let disposed = false;
    let timer;
    const attempt = () => {
      if (disposed || !isActive() || busy.current || finished.current) return;
      sync("auto").catch((error) => {
        if (disposed || !isActive() || !retryable(error) || session.retries >= retryDelays.length) return;
        timer = window.setTimeout(attempt, retryDelays[session.retries++]);
      });
    };
    timer = window.setTimeout(attempt, session.needsLookup && session.meta.savedListingId ? 0 : 900);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [busy, enabled, finished, form, isActive, member, online, persist, session, step, sync, wake]);

  const resolve = (choices) => reconcile(session.conflict, choices);
  const continueWithoutMissing = () => {
    session.missing = false;
    setMissing(null);
    const base = session.meta.baseForm || {};
    setForm((current) => ({
      ...current,
      ...(missing.logo ? { logoPreview: base.logoPreview || "" } : {}),
      ...(missing.cover ? { photoPreview: base.photoPreview || "" } : {}),
    }));
    setWake((value) => value + 1);
  };

  return { device, account, online, conflict, resolve, missing, continueWithoutMissing, contactId,
    sync, restore, persist, isActive, captureConflict, recordLegacy, signal: session.controller?.signal };
}
