import { catalogue } from "./catalogue";

export interface ErrorMessageProps {
  message: string;
  title?: string;
}

export function ErrorMessage({ message, title = catalogue.errors.defaultTitle }: ErrorMessageProps) {
  return (
    <div className="ui-error" role="alert">
      <strong>{title}</strong>
      <span>{message}</span>
    </div>
  );
}
