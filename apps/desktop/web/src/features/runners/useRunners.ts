import { useCallback, useEffect, useRef, useState } from "react";

import type { AuthConnectionRequest } from "../../lib/ipc";
import { isNetworkError, reportNetworkError } from "../../lib/requestStatus";
import { runnersList, type Runner, type RunnersListResponse } from "../../lib/runners";

export interface RunnersState {
  /** What was loaded last. It stays when a later request fails. */
  data: RunnersListResponse | null;
  /** Error of the last request. */
  error: unknown;
}

const NOTHING: RunnersState = { data: null, error: null };

/**
 * All runners, loaded again after `interval` while the window is visible. Only
 * the newest request counts: an answer that comes after a newer request, a
 * change made here or a change of the server is dropped.
 */
export function useRunners(
  connection: AuthConnectionRequest,
  enabled: boolean,
  interval: number,
  onAnswer: () => void,
) {
  const [state, setState] = useState(NOTHING);
  const newestRef = useRef(0);
  const onAnswerRef = useRef(onAnswer);
  useEffect(() => {
    onAnswerRef.current = onAnswer;
  }, [onAnswer]);

  const refresh = useCallback(async () => {
    const request = ++newestRef.current;
    try {
      const data = await runnersList(connection);
      if (request === newestRef.current) {
        setState({ data, error: null });
        onAnswerRef.current();
      }
    } catch (error: unknown) {
      if (request === newestRef.current) {
        setState((previous) => ({ data: previous.data, error }));
        if (isNetworkError(error)) {
          reportNetworkError(error);
        }
      }
    }
  }, [connection]);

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
  const change = useCallback((update: (runners: Runner[]) => Runner[]) => {
    newestRef.current += 1;
    setState((previous) => ({
      ...previous,
      data: previous.data && { ...previous.data, runners: update(previous.data.runners) },
    }));
  }, []);

  return { ...state, refresh, change };
}
