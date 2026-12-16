import { draftGallery } from "./listingDrafts";

export const hasUploads = (form) => Boolean(form.logoFile || form.photoFile || form.galleryFiles?.length);

// Match the acknowledged batch by position in the sent manifest, then by
// File identity in the live editor. A replacement, removal or new caption
// made while uploading always wins over the old snapshot.
export function confirmDraftPhotos(sent, remote, current) {
  const url = (value) => typeof value === "string" && /^https?:\/\//i.test(value);
  const gallery = draftGallery(sent);
  const urls = remote.galleryPreviews || [];
  if ((sent.logoFile && !url(remote.logoPreview)) ||
      (sent.photoFile && !url(remote.photoPreview)) ||
      gallery.length !== urls.length || urls.some((value, i) =>
        !url(value) || (gallery[i].url && value !== gallery[i].url))) {
    throw new Error("Photo upload could not be verified. Check your account draft before retrying.");
  }
  const result = { ...current };
  for (const kind of ["logo", "photo"]) {
    const file = kind + "File";
    if (sent[file] && sent[file] === current[file]) {
      result[file] = null;
      result[kind + "Preview"] = remote[kind + "Preview"];
    }
  }
  const uploaded = new Map();
  gallery.forEach(({ upload }, i) => {
    if (upload !== undefined) uploaded.set(sent.galleryPreviews[i], { file: sent.galleryFiles[upload], url: urls[i] });
  });
  if (uploaded.size) {
    result.galleryFiles = [];
    result.galleryAltByUrl = { ...current.galleryAltByUrl };
    result.galleryPreviews = draftGallery(current).map(({ url, upload, alt }, i) => {
      if (url) return url;
      const local = current.galleryPreviews[i];
      const file = current.galleryFiles[upload];
      const saved = uploaded.get(local);
      if (!saved || file !== saved.file) {
        result.galleryFiles.push(file);
        return local;
      }
      delete result.galleryAltByUrl[local];
      result.galleryAltByUrl[saved.url] = alt;
      return saved.url;
    });
  }
  return result;
}

// Guest photos remain on-device until registration. Prepare only large
// camera JPEGs, one at a time. Keep the originals for recovery and fall back
// to them if encoding is unsupported, unhelpful or still running at submit.
const prepared = new WeakMap();
let preparation = Promise.resolve();
export function prepareGallery(files) {
  if (typeof createImageBitmap !== "function") return;
  for (const file of files || []) {
    if (file.type !== "image/jpeg" || file.size < 2 * 1024 * 1024 || prepared.has(file)) continue;
    prepared.set(file, file);
    preparation = preparation.then(async () => {
      const image = await createImageBitmap(file, { imageOrientation: "from-image" });
      let canvas;
      try {
        const scale = 2560 / Math.max(image.width, image.height);
        if (scale >= 1) return;
        canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
        if (blob?.type === file.type && blob.size && blob.size < file.size) {
          prepared.set(file, new File([blob], file.name, { type: file.type, lastModified: file.lastModified }));
        }
      } finally {
        image.close();
        if (canvas) canvas.width = canvas.height = 0;
      }
    }).catch(() => {});
  }
  return preparation;
}

export function preparedGallery(files) {
  return files.map((file) => prepared.get(file) || file);
}
