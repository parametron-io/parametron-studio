/** Id of the band that says why nothing can be changed. */
export const PAUSED_ID = "admin-paused";

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}
