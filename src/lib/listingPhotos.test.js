import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmDraftPhotos, prepareGallery, preparedGallery } from "./listingPhotos";

const logoFile = new File(["image"], "logo.png");
const photoFile = new File(["cover"], "cover.jpg");
const galleryFile = new File(["first"], "1.jpg");
const old = "https://cms.example.test/old.jpg";
const saved = "https://cms.example.test/new.jpg";
const sent = {
  logoFile, photoFile, logoPreview: "blob:logo", photoPreview: "blob:cover", coverZoom: "1.2",
  galleryPreviews: [old, "blob:1"], galleryFiles: [galleryFile], galleryAltByUrl: { "blob:1": "Before" },
};
const remote = {
  logoPreview: "https://cms.example.test/logo.png", photoPreview: "https://cms.example.test/cover.jpg",
  galleryPreviews: [old, saved], description: "Earlier", coverZoom: "1",
};

describe("photo acknowledgement", () => {
  it("confirms the batch without replacing later text, positioning or captions", () => {
    const current = { ...sent, description: "Latest", galleryAltByUrl: { "blob:1": "Edited" } };
    expect(confirmDraftPhotos(sent, remote, current)).toMatchObject({
      logoFile: null, photoFile: null, galleryFiles: [], description: "Latest", coverZoom: "1.2",
      photoPreview: remote.photoPreview, logoPreview: remote.logoPreview, galleryAltByUrl: { [saved]: "Edited" },
    });
  });

  it("respects replacements, removals, order and files added during upload", () => {
    const next = new File(["another"], "next.png");
    const current = {
      ...sent, logoFile: null, logoPreview: "", photoFile: next, photoPreview: "blob:replaced",
      galleryPreviews: ["blob:added", "blob:1"], galleryFiles: [next, galleryFile],
    };
    expect(confirmDraftPhotos(sent, remote, current)).toMatchObject({
      logoFile: null, logoPreview: "", photoFile: next, photoPreview: "blob:replaced",
      galleryPreviews: ["blob:added", saved], galleryFiles: [next],
    });
    const removed = { ...current, galleryPreviews: [], galleryFiles: [] };
    expect(confirmDraftPhotos(sent, remote, removed).galleryPreviews).toEqual([]);
  });

  it("retains local files for an incomplete or mismatched receipt", () => {
    for (const changes of [{ photoPreview: "" }, { galleryPreviews: [old] }, { galleryPreviews: [saved, old] }]) {
      expect(() => confirmDraftPhotos(sent, { ...remote, ...changes }, sent)).toThrow(/could not be verified/);
    }
    expect(sent.galleryFiles).toEqual([galleryFile]);
  });
});

describe("guest camera photos", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("prepares a large JPEG once, preserving proportions and the original recovery file", async () => {
    const file = new File([new Uint8Array(2097152)], "1.jpg", { type: "image/jpeg" });
    const close = vi.fn();
    const decode = vi.fn().mockResolvedValue({ width: 4000, height: 3000, close });
    const drawImage = vi.fn();
    vi.stubGlobal("createImageBitmap", decode);
    vi.stubGlobal("document", { createElement: () => ({
      getContext: () => ({ drawImage }), toBlob: (done) => done(new Blob(["smaller"], { type: file.type })),
    }) });
    const files = [file, logoFile];
    const preparing = prepareGallery(files);
    expect(preparedGallery(files)[0]).toBe(file);
    await preparing;
    await prepareGallery(files);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2560, 1920);
    expect(close).toHaveBeenCalledOnce();
    expect(preparedGallery(files)[0].size).toBe(7);
    expect(preparedGallery(files)[1]).toBe(logoFile);
    expect(files[0].size).toBe(2097152);
  });

  it("falls back to the original if decoding fails", async () => {
    const file = new File([new Uint8Array(2097152)], "2.jpg", { type: "image/jpeg" });
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("unsupported")));
    await prepareGallery([file]);
    expect(preparedGallery([file])[0]).toBe(file);
  });
});
