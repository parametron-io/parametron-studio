import { useCallback } from "react";

import type { AuthConnectionRequest } from "../../lib/ipc";
import { runnersList, type Runner } from "../../lib/runners";
import { useAdminData, type AdminDataOptions } from "../admin/useAdminData";

/** All runners of the server. */
export function useRunners(
  connection: AuthConnectionRequest,
  options: Omit<AdminDataOptions<unknown>, "load">,
) {
  const load = useCallback(() => runnersList(connection), [connection]);
  const { change: changeData, ...state } = useAdminData({ ...options, load });
  const change = useCallback(
    (update: (runners: Runner[]) => Runner[]) =>
      changeData((data) => ({ ...data, runners: update(data.runners) })),
    [changeData],
  );
  return { ...state, change };
}
