import { useCallback, useEffect, useRef, useState } from "react";

import { errorCodeOf, isNetworkError, reportNetworkError } from "../../lib/requestStatus";

export interface AdminData<T> {
  /** What was loaded last. It stays when a later request fails. */
  data: T | null;
  /** Error of the last request. */
  error: unknown;
}

export interface AdminDataOptions<T> {
  /** Must keep its identity: a new one loads again. */
  load: () => Promise<T>;
  enabled: boolean;
  /** Time in ms. */
  interval: number;
  /** The server answered. */
  onAnswer?: () => void;
  /** The server says that the user is not an administrator. */
  onForbidden?: () => void;
}

/**
 * The data of an admin page, loaded again after `interval` while the window is
 * visible. Only the newest request counts: an answer that comes after a newer
 * request, a change made here or a change of the server is dropped.
 */
export function useAdminData<T>({
  load,
  enabled,
  interval,
  onAnswer,
  onForbidden,
}: AdminDataOptions<T>) {
  const [state, setState] = useState<AdminData<T>>({ data: null, error: null });
  const newestRef = useRef(0);
  const callbacksRef = useRef({ onAnswer, onForbidden });
  useEffect(() => {
    callbacksRef.current = { onAnswer, onForbidden };
  }, [onAnswer, onForbidden]);

  const refresh = useCallback(async () => {
    const request = ++newestRef.current;
    try {
      const data = await load();
      if (request === newestRef.current) {
        setState({ data, error: null });
        callbacksRef.current.onAnswer?.();
      }
    } catch (error: unknown) {
      if (request === newestRef.current) {
        setState((previous) => ({ data: previous.data, error }));
        if (isNetworkError(error)) {
          reportNetworkError(error);
        } else if (errorCodeOf(error) === "forbidden") {
          callbacksRef.current.onForbidden?.();
        }
      }
    }
  }, [load]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    let timer: number | undefined;
    const load = async () => {
      window.clearTimeout(timer);
      await refresh();
      window.clearTimeout(timer);
      if (active && document.visibilityState !== "hidden") {
        timer = window.setTimeout(() => void load(), interval);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        window.clearTimeout(timer);
      } else {
        void load();
      }
    };
    if (document.visibilityState !== "hidden") {
      void load();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      newestRef.current += 1;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, interval, refresh]);

  /** Show the answer of a change at once. Requests from before it are dropped. */
  const change = useCallback((update: (data: T) => T) => {
    newestRef.current += 1;
    setState((previous) => ({
      ...previous,
      data: previous.data && update(previous.data),
    }));
  }, []);

  return { ...state, refresh, change };
}
