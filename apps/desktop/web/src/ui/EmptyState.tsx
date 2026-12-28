import type { ReactNode } from "react";

import { catalogue } from "./catalogue";

export interface EmptyStateProps {
  title?: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({
  title = catalogue.empty.defaultTitle,
  description = catalogue.empty.defaultDescription,
  action,
}: EmptyStateProps) {
  return (
    <div className="ui-empty" role="status">
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action && <div className="ui-empty-action">{action}</div>}
    </div>
  );
}
