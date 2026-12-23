/**
 * API context: one ApiClient instance per app, bound to Clerk's token getter.
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useAuth } from "@clerk/clerk-react";
import { createApiClient, type ApiClient } from "../lib/api";

const ApiContext = createContext<ApiClient | null>(null);

export function ApiProvider({ children }: { children: ReactNode }) {
  const { getToken } = useAuth();
  const client = useMemo(
    // createApiClient handles the public (1.5s) vs protected (10s) token
    // timeouts internally; a getToken throw is treated as "no token".
    () =>
      createApiClient(() => Promise.resolve(getToken()).catch(() => null)),
    [getToken],
  );
  return <ApiContext.Provider value={client}>{children}</ApiContext.Provider>;
}

export function useApi(): ApiClient {
  const client = useContext(ApiContext);
  if (!client) throw new Error("useApi must be used within ApiProvider");
  return client;
}
