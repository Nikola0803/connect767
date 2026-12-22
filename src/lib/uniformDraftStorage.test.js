import { beforeEach, describe, expect, it } from "vitest";
import { finishUniformReturn, rememberUniformReturn, uniformDraftStorage } from "./uniformDraftStorage";
import { createUniformOrderDesign, loadUniformOrderDesigns, persistUniformOrderDesigns } from "./uniformOrderDraft";

const kit = "c767:studio:soccer:blank-canvas";
const prompt = "connect767-ai-prompt-history:Soccer";
const path = "/uniforms?sport=soccer&step=review";
function signIn(id) {
  localStorage.setItem("c767_auth_token", "test-" + id);
  localStorage.setItem("c767_auth_user", JSON.stringify({ id }));
}

function chooseRegistration() {
  const target = document.createElement("a");
  target.href = "/auth/register/buyer?redirect=" + encodeURIComponent(path);
  rememberUniformReturn({ target });
}

describe("uniform studio ownership", () => {
  beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });

  it("does not expose or delete legacy ownerless projects, history or multi-design orders", () => {
    localStorage.setItem(kit, "unknown");
    localStorage.setItem(prompt, "ownerless");
    localStorage.setItem("c767:uniform-order-designs:v1", JSON.stringify([{ id: "x", payload: { roster: ["legacy"] } }]));
    expect(uniformDraftStorage().getItem(kit)).toBeNull();
    signIn(1);
    expect(uniformDraftStorage().getItem(prompt)).toBeNull();
    expect(loadUniformOrderDesigns()).toEqual([]);
    expect(localStorage.getItem(kit)).toBe("unknown");
  });

  it("carries guest work only through an explicit studio return, once", () => {
    uniformDraftStorage().setItem(kit, "new draft");
    uniformDraftStorage().setItem("delivery:" + kit, "guest address");
    uniformDraftStorage().setItem(prompt, "guest history");
    persistUniformOrderDesigns([createUniformOrderDesign({ roster: ["guest team"], contact: { email: "private@example.test" } })]);
    expect(localStorage.length).toBe(0);
    chooseRegistration();
    signIn(2);
    finishUniformReturn(path);
    expect(uniformDraftStorage().getItem(kit)).toBe("new draft");
    expect(uniformDraftStorage().getItem("delivery:" + kit)).toBe("guest address");
    expect(uniformDraftStorage().getItem(prompt)).toBe("guest history");
    expect(loadUniformOrderDesigns()[0].payload.roster).toEqual(["guest team"]);
    expect(JSON.stringify(localStorage)).not.toMatch(/guest address|private@example/);
    localStorage.removeItem("c767_auth_token");
    expect(uniformDraftStorage().getItem(kit)).toBeNull();
    expect(loadUniformOrderDesigns()).toEqual([]);
    signIn(3);
    finishUniformReturn(path);
    expect(uniformDraftStorage().getItem(prompt)).toBeNull();
    expect(loadUniformOrderDesigns()).toEqual([]);
  });

  it("does not silently claim guest data on unrelated login or overwrite a saved project", () => {
    uniformDraftStorage().setItem(kit, "pending");
    signIn(2);
    finishUniformReturn(path);
    expect(uniformDraftStorage().getItem(kit)).toBeNull();
    uniformDraftStorage().setItem(kit, "owned");
    localStorage.removeItem("c767_auth_token");
    uniformDraftStorage().setItem(kit, "guest");
    chooseRegistration();
    signIn(2);
    finishUniformReturn(path);
    expect(uniformDraftStorage().getItem(kit)).toBe("owned");
  });
});
