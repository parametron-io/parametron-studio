export const CHECKIN_MESSAGE_MAX_LENGTH = 4096;
export const CHECKIN_MESSAGE_TAB_SPACES = "    ";

export function checkinMessageLength(value: string): number {
  return Array.from(value).length;
}

export function normalizeCheckinMessageInput(raw: string): string {
  const unified = raw.replace(/\r\n/g, "\n");
  const expanded = unified.replace(/\t/g, CHECKIN_MESSAGE_TAB_SPACES);
  const characters = Array.from(expanded);
  if (characters.length <= CHECKIN_MESSAGE_MAX_LENGTH) return expanded;
  return characters.slice(0, CHECKIN_MESSAGE_MAX_LENGTH).join("");
}

export function checkinMessageForSubmit(value: string): string | undefined {
  const normalized = normalizeCheckinMessageInput(value);
  return normalized.trim() ? normalized : undefined;
}
