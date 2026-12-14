import { createContext, useContext, useEffect } from "react";

export const NetworkContext = createContext(null);
const emptyProfiles = [];
const inactiveNetwork = { available: false, profiles: emptyProfiles, actorId: 0, revision: 0, statuses: {} };

export function useNetwork() {
  const network = useContext(NetworkContext) || inactiveNetwork;
  const enable = network.enable;
  useEffect(() => { enable?.(); }, [enable]);
  return network;
}
