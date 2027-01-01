import { useEffect, useRef, useState } from "react";

import { reportFrontendError } from "../../lib/diagnostics";
import { errorViewOf, type ErrorView } from "../../lib/errors";
import { errorCodeOf, reportNetworkError, reportSessionError } from "../../lib/requestStatus";

/**
 * One request at a time. Its answer is dropped when the page or dialog is gone.
 * `known` has the text of the page for a code of the server.
 */
export function useRequest(
  component: string,
  known?: (code: string, error: unknown) => string | null,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorView>();
  const busyRef = useRef(false);
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  /** Shows an error that the page found itself in an answer. */
  function fail(title: string, problem: unknown) {
    setError(errorViewOf(problem, title, known?.(errorCodeOf(problem), problem), title));
    reportNetworkError(problem);
    reportSessionError(problem);
    reportFrontendError(component, problem);
  }

  async function run<T>(
    /** Title of the error, when there is one. */
    failed: string,
    request: () => Promise<T>,
    onDone: (answer: T) => void,
    /** `true` when the page shows the error in its own way. */
    onError?: (error: unknown) => boolean,
  ) {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const answer = await request();
      busyRef.current = false;
      if (activeRef.current) {
        setBusy(false);
        onDone(answer);
      }
    } catch (problem: unknown) {
      busyRef.current = false;
      if (!activeRef.current) {
        return;
      }
      setBusy(false);
      if (onError?.(problem)) {
        return;
      }
      fail(failed, problem);
    }
  }
  return { busy, error, run, fail };
}
