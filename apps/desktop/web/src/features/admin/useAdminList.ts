import { useCallback, useEffect, useRef } from "react";

import type { ListPage, ListPart } from "../../lib/adminActivity";
import { catalogue } from "../../ui";
import { useAdminData, type AdminDataOptions } from "./useAdminData";
import { useRequest } from "./useRequest";

/**
 * A list that loads its newest entries, and older ones with `showOlder`. A
 * refresh loads everything that is shown again, so older entries stay. Another
 * `load` is another list: entries of the one before are never shown in it.
 */
export function useAdminList<T extends { id: number }, P extends ListPage<T>>({
  load,
  ...options
}: Omit<AdminDataOptions<unknown>, "load"> & {
  /** Must keep its identity: a new one is a new list. */
  load: (part: ListPart) => Promise<P>;
}) {
  const shownRef = useRef<{ load: typeof load; oldest?: number }>({ load });
  const loadShown = useCallback(async () => {
    const shown = shownRef.current;
    const downTo = shown.load === load ? shown.oldest : undefined;
    return { load, page: await load(downTo === undefined ? {} : { downTo }) };
  }, [load]);
  const { data, error, refresh, change } = useAdminData({ ...options, load: loadShown });
  const { busy, error: olderError, run } = useRequest("admin-older");

  const page = data?.load === load ? data.page : null;
  const oldest = page?.items.at(-1)?.id;
  useEffect(() => {
    shownRef.current = { load, oldest };
  }, [load, oldest]);

  const showOlder = () => {
    if (oldest === undefined) {
      return;
    }
    void run(
      catalogue.admin.olderFailed,
      () => load({ before: oldest }),
      (older) => {
        // Another list is on its way, and a change would drop its answer.
        if (shownRef.current.load !== load) {
          return;
        }
        change((shown) => ({
          load,
          page: {
            ...older,
            items: [
              ...shown.page.items,
              ...older.items.filter((item) => item.id < (shown.page.items.at(-1)?.id ?? Infinity)),
            ],
          },
        }));
      },
    );
  };

  return {
    /** Null while this list was not loaded yet. */
    page,
    /** This or another list was loaded before. */
    loaded: data !== null,
    error,
    refresh,
    older: { busy, error: olderError, show: showOlder },
  };
}

export type OlderEntries = ReturnType<typeof useAdminList>["older"];
