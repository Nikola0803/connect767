import { customClient } from "../lib/apiClient";

const uncached = { cache: "no-store" };

export function getNetworkIdentities() {
  return customClient.get("/network/identities", {}, uncached);
}

export function getNetworkStatus(ids, actorId = 0) {
  return customClient.get("/network/status", { ids: ids.join(","), actorId }, uncached);
}

export function mutateNetwork(actorId, profileId, action, details = {}) {
  return customClient.post("/network/action", { ...details, actorId, profileId, action });
}

export function getNetworkList({ actorId = 0, profileId, kind, search, page }, signal) {
  return customClient.get("/network/list", { actorId, profileId, kind, search, page }, { ...uncached, signal });
}

export function getNetworkSettings(actorId) {
  return customClient.get("/network/settings", { actorId }, uncached);
}

export function saveNetworkSettings(actorId, settings) {
  return customClient.post("/network/settings", { ...settings, actorId });
}

export function getNetworkNotifications(limit = 20, page = 1) {
  return customClient.get("/community/notifications", { group: "network", limit, page }, uncached);
}
