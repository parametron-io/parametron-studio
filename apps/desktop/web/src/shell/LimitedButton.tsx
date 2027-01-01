import { useId } from "react";

import { Button, type ButtonProps } from "../ui";

/** With a reason it keeps the focus, does nothing, and says why. */
export function LimitedButton({
  reason,
  onClick,
  ...props
}: ButtonProps & { reason: string | null }) {
  const id = useId();
  if (reason === null) {
    return <Button {...props} onClick={onClick} />;
  }
  return (
    <span className="studio-limited">
      <span id={id} className="studio-limited-reason">
        {reason}
      </span>
      <Button {...props} aria-disabled aria-describedby={id} />
    </span>
  );
}
