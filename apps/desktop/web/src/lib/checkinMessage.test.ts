import { describe, expect, it } from "vitest";

import {
  CHECKIN_MESSAGE_MAX_LENGTH,
  CHECKIN_MESSAGE_TAB_SPACES,
  checkinMessageForSubmit,
  checkinMessageLength,
  normalizeCheckinMessageInput,
} from "./checkinMessage";

describe("check-in message normalization", () => {
  it("expands tabs to spaces, normalizes CRLF, and omits blank messages", () => {
    expect(normalizeCheckinMessageInput("Fix\tframe\r\nsecond\tline")).toBe(
      `Fix${CHECKIN_MESSAGE_TAB_SPACES}frame\nsecond${CHECKIN_MESSAGE_TAB_SPACES}line`,
    );
    expect(checkinMessageForSubmit("\t  \r\n")).toBeUndefined();
    expect(checkinMessageForSubmit("  subject\tbody ")).toBe("  subject    body ");
  });

  it("enforces the 4096-character limit by Unicode code point", () => {
    const exact = "ş".repeat(CHECKIN_MESSAGE_MAX_LENGTH);
    expect(normalizeCheckinMessageInput(exact)).toBe(exact);
    expect(checkinMessageLength(normalizeCheckinMessageInput(exact))).toBe(4096);
    const over = normalizeCheckinMessageInput("a".repeat(CHECKIN_MESSAGE_MAX_LENGTH + 25));
    expect(checkinMessageLength(over)).toBe(CHECKIN_MESSAGE_MAX_LENGTH);
    expect(over).toBe("a".repeat(CHECKIN_MESSAGE_MAX_LENGTH));
    const emoji = normalizeCheckinMessageInput("😀".repeat(4100));
    expect(checkinMessageLength(emoji)).toBe(CHECKIN_MESSAGE_MAX_LENGTH);
  });
});
