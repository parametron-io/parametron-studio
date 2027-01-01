import { catalogue } from "../../ui";
import { isAlmostFull, storageOfText } from "./projectText";

/** "18.2 GB of 20 GB" with a bar below it. Without a limit there is no bar. */
export function StorageUse({ used, limit }: { used: number; limit: number | null }) {
  const full = limit !== null && isAlmostFull(used, limit);
  return (
    <div>
      {storageOfText(used, limit)}
      {full && <span className="admin-hidden">, {catalogue.adminProjects.almostFull}</span>}
      {limit !== null && (
        <div className="projects-bar" aria-hidden="true">
          <i
            className={full ? "projects-bar-warn" : undefined}
            style={{ width: `${limit > 0 ? Math.min(100, (used / limit) * 100) : 100}%` }}
          />
        </div>
      )}
    </div>
  );
}
