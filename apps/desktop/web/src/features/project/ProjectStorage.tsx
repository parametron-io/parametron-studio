import { useCallback } from "react";

import { errorMessageOf } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { storageText } from "../../lib/limits";
import { projectStorage } from "../../lib/projects";
import { Button, ErrorMessage, catalogue } from "../../ui";
import { useAdminData } from "../admin/useAdminData";

const text = catalogue.limits;
const REFRESH_INTERVAL_MS = 60_000;

/** Used storage and its limit, for the owner of a project to read. */
export function ProjectStorage({
  connection,
  projectSlug,
  online,
}: {
  connection: AuthConnectionRequest;
  projectSlug: string;
  online: boolean;
}) {
  const load = useCallback(
    () => projectStorage({ connection, project: projectSlug }),
    [connection, projectSlug],
  );
  const { data, error, refresh } = useAdminData({
    load,
    enabled: online,
    interval: REFRESH_INTERVAL_MS,
  });
  return (
    <section className="project-storage" aria-label={text.storageTitle}>
      <h2 className="studio-section-title">{text.storageTitle}</h2>
      {data && (
        <div className="project-storage-box">
          <p>{storageText(data.usedBytes, data.limitBytes)}</p>
          {data.limitBytes !== undefined && (
            <p className="studio-muted">{text.storageAdminOnly}</p>
          )}
        </div>
      )}
      {!data && !error && online && (
        <p className="studio-status" role="status">
          {text.storageLoading}
        </p>
      )}
      {!data && Boolean(error) && (
        <>
          <ErrorMessage title={text.storageFailed} message={errorMessageOf(error, text.storageFailed)} />
          <div className="project-workflows-actions">
            <Button variant="secondary" onClick={() => void refresh()}>
              {catalogue.project.retry}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
