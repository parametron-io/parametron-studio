import { describe, expect, it } from "vitest";

import { PROJECT_IDENTIFIER_MAX_LENGTH, suggestProjectIdentifier } from "./projectIdentifier";

describe("suggestProjectIdentifier", () => {
  it("folds Turkish letters into lowercase ASCII words", () => {
    expect(suggestProjectIdentifier("Şişli Güneş Ürünleri Ölçü Çalışması İstanbul")).toBe(
      "sisli-gunes-urunleri-olcu-calismasi-istanbul",
    );
    expect(suggestProjectIdentifier("IĞDIR ÇĞÜÖŞİ")).toBe("igdir-cguosi");
  });

  it("returns an empty identifier for a name made only of symbols", () => {
    expect(suggestProjectIdentifier("!!! *** ---")).toBe("");
    expect(suggestProjectIdentifier("   ")).toBe("");
  });

  it("collapses separators, trims edges, and truncates long names", () => {
    expect(suggestProjectIdentifier("  Packaging   Line!! ")).toBe("packaging-line");
    const longName = `${"a".repeat(63)}-${"b".repeat(20)}`;
    const identifier = suggestProjectIdentifier(longName);
    expect(identifier).toBe("a".repeat(63));
    expect(identifier.length).toBeLessThanOrEqual(PROJECT_IDENTIFIER_MAX_LENGTH);
    expect(suggestProjectIdentifier("a".repeat(100))).toHaveLength(
      PROJECT_IDENTIFIER_MAX_LENGTH,
    );
  });
});
