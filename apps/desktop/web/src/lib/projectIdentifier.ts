const TURKISH_ASCII_MAP: Record<string, string> = {
  ş: "s",
  Ş: "s",
  ğ: "g",
  Ğ: "g",
  ü: "u",
  Ü: "u",
  ö: "o",
  Ö: "o",
  ç: "c",
  Ç: "c",
  ı: "i",
  İ: "i",
  â: "a",
  Â: "a",
  î: "i",
  Î: "i",
  û: "u",
  Û: "u",
};

export const PROJECT_IDENTIFIER_MAX_LENGTH = 64;

/**
 * Suggest a PDM project slug from a display name. Turkish letters are folded
 * explicitly, non-ASCII marks are removed, runs of separators collapse to one
 * hyphen, and the result is bounded to PDM's 64-character slug limit.
 */
export function suggestProjectIdentifier(name: string): string {
  const mapped = Array.from(name)
    .map((character) => TURKISH_ASCII_MAP[character] ?? character)
    .join("");
  const folded = mapped
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const slug = folded
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= PROJECT_IDENTIFIER_MAX_LENGTH) {
    return slug;
  }
  return slug.slice(0, PROJECT_IDENTIFIER_MAX_LENGTH).replace(/-+$/g, "");
}
