import { useEffect, useRef, useState } from "react";

import { browseProjects, browseRepositories } from "../../lib/browse";
import { reportFrontendError } from "../../lib/diagnostics";
import { errorMessageOf } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { reportNetworkError } from "../../lib/requestStatus";
import { dateText, hasConnected, imageVersion } from "../../lib/runnerView";
import { runnerUpdateCommand, type Runner } from "../../lib/runners";
import { showToast } from "../../lib/toast";
import type { AppRoute } from "../../shell/route";
import { ErrorMessage, catalogue } from "../../ui";
import { Box, LinkButton } from "../admin/AdminParts";
import { fill } from "../admin/adminText";
import { Command, CopyButton } from "./RunnerParts";
import { lastSeen } from "./runnerText";

const text = catalogue.runners;
const LOG_COMMAND = "docker logs --tail 50 parametron-runner";

function UpdateBox({
  connection,
  runner,
  runnerImage,
  paused,
}: {
  connection: AuthConnectionRequest;
  runner: Runner;
  runnerImage: string;
  paused: boolean;
}) {
  const [command, setCommand] = useState("");
  const [error, setError] = useState<string>();
  const { id, allowsCommands } = runner;

  useEffect(() => {
    if (paused) {
      return;
    }
    let active = true;
    runnerUpdateCommand({ connection, runnerId: id })
      .then((loaded) => {
        if (active) {
          setCommand(loaded);
          setError(undefined);
        }
      })
      .catch((problem: unknown) => {
        if (active) {
          setError(errorMessageOf(problem, text.updateFailed));
          reportNetworkError(problem);
          reportFrontendError("runner-update-command", problem);
        }
      });
    return () => {
      active = false;
    };
    // The command depends on the image of the server and the permission of the runner.
  }, [connection, id, allowsCommands, runnerImage, paused]);

  return (
    <Box title={text.updateTitle} action={command && <CopyButton primary command={command} />}>
      <p>
        {fill(text.updateText, {
          version: runner.version || text.notKnown,
          needed: imageVersion(runnerImage),
        })}
      </p>
      {command && <Command label={text.updateLabel}>{command}</Command>}
      {error && !command && <ErrorMessage title={text.updateFailed} message={error} />}
    </Box>
  );
}

export function RunnerDetails({
  connection,
  runner,
  runnerImage,
  now,
  paused,
  onNavigate,
}: {
  connection: AuthConnectionRequest;
  runner: Runner;
  runnerImage: string;
  now: Date;
  paused: boolean;
  onNavigate: (route: AppRoute) => void;
}) {
  const seen = lastSeen(runner, now);
  const job = runner.currentJob;
  const { project } = runner;
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  /** A runner has only the names, but the pages need the whole project and repository. */
  const open = async (projectSlug: string, repositorySlug?: string) => {
    const pageOf = async (): Promise<AppRoute | null> => {
      const { projects } = await browseProjects({ connection, includeArchived: true });
      const found = projects.find((item) => item.slug === projectSlug);
      if (!found || !repositorySlug) {
        return found ? { name: "project", project: found } : null;
      }
      const { repositories } = await browseRepositories({
        connection,
        project: projectSlug,
        includeArchived: true,
      });
      const repository = repositories.find((item) => item.slug === repositorySlug);
      return repository
        ? { name: "repository", project: found, repository, section: "files" }
        : null;
    };
    try {
      const page = await pageOf();
      if (!activeRef.current) {
        return;
      }
      if (page) {
        onNavigate(page);
      } else {
        showToast(text.openFailed, "error");
      }
    } catch (error: unknown) {
      if (activeRef.current) {
        showToast(text.openFailed, "error");
        reportNetworkError(error);
        reportFrontendError("runner-open", error);
      }
    }
  };
  return (
    <>
      {runner.phase === "offline" && (
        <Box title={text.offlineTitle} action={<CopyButton command={LOG_COMMAND} />}>
          <p>{fill(text.offlineText, { seen: seen.charAt(0).toLowerCase() + seen.slice(1) })}</p>
          <p className="admin-muted">{text.offlineLook}</p>
          <Command label={text.logLabel}>{LOG_COMMAND}</Command>
        </Box>
      )}
      {runner.phase === "update_needed" && (
        <UpdateBox
          connection={connection}
          runner={runner}
          runnerImage={runnerImage}
          paused={paused}
        />
      )}
      <Box title={text.details}>
        <dl className="admin-facts">
          <dt>{text.columns.workingOn}</dt>
          <dd>
            {job ? (
              <LinkButton paused={paused} onClick={() => void open(job.project.slug, job.repo.slug)}>
                {job.project.name} / {job.repo.name}
              </LinkButton>
            ) : (
              text.nothing
            )}
          </dd>
          <dt>{text.columns.worksFor}</dt>
          <dd>
            {project ? (
              <LinkButton paused={paused} onClick={() => void open(project.slug)}>
                {project.name}
              </LinkButton>
            ) : (
              text.allProjects
            )}
          </dd>
          <dt>{text.columns.lastSeen}</dt>
          <dd>{seen}</dd>
          <dt>{text.freecad}</dt>
          <dd>{runner.cadVersion || text.notKnown}</dd>
          <dt>{text.version}</dt>
          <dd>{runner.version || text.notKnown}</dd>
          <dt>{text.repositoryCommands}</dt>
          <dd>
            {!hasConnected(runner) ? (
              text.notKnown
            ) : runner.allowsCommands ? (
              <span className="admin-warn">{text.allowed}</span>
            ) : (
              text.notAllowed
            )}
          </dd>
          <dt>{text.added}</dt>
          <dd>{dateText(runner.createdAt, now)}</dd>
        </dl>
      </Box>
    </>
  );
}
