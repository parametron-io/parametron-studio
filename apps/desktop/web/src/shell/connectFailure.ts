import { isCertificateError, isNetworkError, errorCodeOf } from "../lib/requestStatus";
import { hostOf } from "../lib/serverAddress";
import { catalogue } from "../ui";

export interface FailureNote {
  title?: string;
  message: string;
}

/** Why a server could not be reached, or null for any other error. */
export function connectFailureNote(error: unknown, address: string): FailureNote | null {
  const text = catalogue.connect;
  const code = errorCodeOf(error);
  const note = (title: string, message: string): FailureNote => ({
    title: title.replace("{host}", hostOf(address)),
    message: message.replace("{host}", hostOf(address)),
  });
  if (isCertificateError(error)) {
    return note(text.certificateTitle, text.certificateText);
  }
  // A PDM server never answers with a redirect.
  if (code === "not_a_pdm_server" || code === "redirect_rejected") {
    return note(text.notPdmTitle, text.notPdmText);
  }
  return isNetworkError(error) ? note(text.noAnswerTitle, text.noAnswerText) : null;
}
