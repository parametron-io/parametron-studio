import { errorCodeOf } from "../../lib/requestStatus";
import {
  addressProblem,
  nameProblem,
  type AddressProblem,
  type NameProblem,
} from "../../lib/runnerView";
import type { Runner } from "../../lib/runners";
import { catalogue } from "../../ui";

const text = catalogue.runners;

const NAMES: Record<NameProblem, string> = {
  missing: text.nameMissing,
  invalid: text.nameInvalid,
  taken: text.nameTaken,
};

const ADDRESSES: Record<AddressProblem, string> = {
  invalid: text.addressInvalid,
  local: text.addressLocal,
};

export interface FieldErrors {
  name?: string;
  address?: string;
}

export function checkName(name: string, runners: Runner[]): FieldErrors {
  const problem = nameProblem(name, runners);
  return problem ? { name: NAMES[problem] } : {};
}

export function checkAddress(address: string): FieldErrors {
  const problem = addressProblem(address);
  return problem ? { address: ADDRESSES[problem] } : {};
}

/** Text next to a field for what the server or Studio refused, `null` for other errors. */
export function fieldErrorOf(error: unknown): FieldErrors | null {
  switch (errorCodeOf(error)) {
    case "runner_exists":
      return { name: NAMES.taken };
    case "invalid_runner_name":
      return { name: NAMES.invalid };
    case "invalid_runner_server_address":
      return { address: ADDRESSES.invalid };
    case "local_runner_server_address":
      return { address: ADDRESSES.local };
    default:
      return null;
  }
}
