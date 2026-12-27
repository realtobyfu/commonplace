const MAX_CHARS = 60;

/** The browser tab: what was asked, cut at a word. */
export function pageTitle(firstQuestion: string | null): string {
  const question = firstQuestion?.replace(/\s+/g, " ").trim();
  if (!question) return "Commonplace";
  if (question.length <= MAX_CHARS) return `${question} | Commonplace`;
  const head = question.slice(0, MAX_CHARS + 1);
  const lastSpace = head.lastIndexOf(" ");
  const cut = question.slice(0, lastSpace > 0 ? lastSpace : MAX_CHARS);
  return `${cut.replace(/[\s,;:.–—-]+$/, "")}… | Commonplace`;
}
