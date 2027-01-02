/** "Today 11:40" as it stands inside a sentence. */
export function inSentence(time: string): string {
  return /^(Today|Yesterday|Tomorrow|Just now|Never)/.test(time)
    ? time.charAt(0).toLowerCase() + time.slice(1)
    : time;
}

/** Id of the band that says why nothing can be changed. */
export const PAUSED_ID = "admin-paused";

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}
