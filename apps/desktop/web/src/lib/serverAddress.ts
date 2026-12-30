/** Add `https://` when the address has no scheme. */
export function completeServerAddress(input: string): string {
  const address = input.trim();
  return address && !address.includes("://") ? `https://${address}` : address;
}

export function isHttpAddress(address: string): boolean {
  return /^http:\/\//i.test(address.trim());
}

export function isServerAddress(address: string): boolean {
  return /^https?:\/\/[^\s/]+/i.test(address) && URL.canParse(address);
}

/** Host and port, as shown to the user. */
export function hostOf(address: string): string {
  return address
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/^.*@/, "");
}
