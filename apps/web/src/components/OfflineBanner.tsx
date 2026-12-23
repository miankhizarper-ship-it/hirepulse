/**
 * Offline banner (Phase 6B STEP 6): fixed notice when the browser loses
 * network connectivity. Announced via role="status" so screen readers report
 * the state change. TanStack Query retries automatically once connectivity
 * returns.
 */
import { useEffect, useState } from "react";

export function OfflineBanner() {
  const [offline, setOffline] = useState<boolean>(
    typeof navigator !== "undefined" && navigator.onLine === false,
  );

  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    window.addEventListener("offline", update);
    window.addEventListener("online", update);
    return () => {
      window.removeEventListener("offline", update);
      window.removeEventListener("online", update);
    };
  }, []);

  if (!offline) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-50 bg-danger px-4 py-2 text-center text-sm font-medium text-on-danger"
    >
      You are offline — changes cannot be saved until the connection returns.
    </div>
  );
}
