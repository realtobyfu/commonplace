/** Stored text as it should look on screen. Stored values never change. */

/**
 * The model writes narrow no-break spaces between words. The page's fonts draw
 * them so thin that the words run together, so they become ordinary no-break
 * spaces. The non-breaking hyphen (U+2011) and everything else stays.
 */
export function widenThinSpaces(text: string): string {
  return text.replace(/[\u202F\u2009\u200A\u2006\u2008]/g, "\u00A0");
}

/** A markdown rule: nothing but three or more of one of - * _. */
export function isRule(line: string): boolean {
  return /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line);
}

/**
 * Some packs store authors as slugs: "plato", "john-mccall", "vladimir-s".
 * A name that already has a capital letter is a real name and stays as it is.
 */
export function displayAuthor(author: string): string {
  if (author !== author.toLowerCase()) return author;
  const parts = author.split(/[-\s]+/).filter(Boolean);
  return parts
    .map((part, i) => {
      if (i > 0 && i === parts.length - 1 && /^\p{L}$/u.test(part)) {
        return `${part.toUpperCase()}.`;
      }
      const mc = part.match(/^mc(\p{L})(.*)$/u);
      if (mc) return `Mc${(mc[1] ?? "").toUpperCase()}${mc[2] ?? ""}`;
      return part.replace(/^\p{L}/u, (letter) => letter.toUpperCase());
    })
    .join(" ");
}
