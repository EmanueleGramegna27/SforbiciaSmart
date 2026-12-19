import { useEffect, useState } from "react";
import { resolveApiUrl } from "./api";
import { detectIsMobileApp } from "./platform";

let cachedStatusPromise: Promise<boolean> | null = null;
let cachedPaidPlansEnabled: boolean | null = null;

async function fetchPaidPlansEnabled(): Promise<boolean> {
  if (detectIsMobileApp()) {
    return false;
  }
  if (cachedPaidPlansEnabled !== null) {
    return cachedPaidPlansEnabled;
  }
  if (!cachedStatusPromise) {
    cachedStatusPromise = fetch(resolveApiUrl("/api/billing/status"), {
      method: "GET",
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) return false;
        const data = await res.json().catch(() => ({}));
        return Boolean(data?.paidPlansEnabled === true);
      })
      .catch(() => false)
      .then((enabled) => {
        cachedPaidPlansEnabled = enabled;
        return enabled;
      });
  }
  return cachedStatusPromise;
}

/**
 * Queries the server's authoritative billing pause switch (`PAID_PLANS_ENABLED`).
 * Fails closed to `false` on native apps, network errors, or while paused.
 */
export function usePaidPlansEnabled(): { paidPlansEnabled: boolean; loading: boolean } {
  const isNative = detectIsMobileApp();
  const [paidPlansEnabled, setPaidPlansEnabled] = useState<boolean>(() =>
    isNative ? false : Boolean(cachedPaidPlansEnabled)
  );
  const [loading, setLoading] = useState<boolean>(
    () => !isNative && cachedPaidPlansEnabled === null
  );

  useEffect(() => {
    if (isNative) {
      setPaidPlansEnabled(false);
      setLoading(false);
      return;
    }
    let mounted = true;
    void fetchPaidPlansEnabled().then((enabled) => {
      if (!mounted) return;
      setPaidPlansEnabled(enabled);
      setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, [isNative]);

  return { paidPlansEnabled, loading };
}
