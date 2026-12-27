/**
 * Provenance markers (§11 steps 3–4). The synthesis prompt instructs the
 * model to append [[p:PASSAGE_ID]] after grounded claims. gpt-oss-120b often
 * writes something close to that instead. Every shape is matched here, for the
 * stored text and for the page, so that no raw id reaches the reader.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * Any citation attempt, usable or not. Seen in live answers:
 *   [[p:UUID]]  [[UUID]]  [[p:UUID]§0]  [[p:UUID] §0]  [[p:11]]  【p:30】
 * Also [p:UUID], the form that working memory itself uses, and several ids in
 * one marker. No class crosses a bracket, so surrounding prose is safe.
 */
export const CITATION_RE = new RegExp(
  [
    String.raw`\[\[[^[\]]{1,200}\](?:\s*§\s*\d+\]|§\d+|\])?`,
    String.raw`\[p:\s*${UUID}[^[\]]{0,160}\]`,
    String.raw`【\s*p:[^】]{0,200}】`,
    String.raw`【\s*${UUID}[^】]{0,40}】`,
  ].join("|"),
  "gi",
);

/** The passage ids in one marker. Ordinals and cut-off ids give none. */
export function citationIds(marker: string): string[] {
  const ids = marker.match(new RegExp(String.raw`\b${UUID}\b`, "gi")) ?? [];
  return [...new Set(ids.map((id) => id.toLowerCase()))];
}

// Code is not prose: `[[Int]]` is a Swift type, and indentation matters.
const CODE_RE = /```[\s\S]*?(?:```|$)|`[^`\n]+`/g;

/** Rewrite the prose of an answer and leave its code as it is. */
function outsideCode(text: string, rewrite: (prose: string) => string): string {
  const code: string[] = [];
  const held = text
    .replace(/[\uE002\uE003]/g, "")
    .replace(CODE_RE, (part) => `\uE002${code.push(part) - 1}\uE003`);
  return rewrite(held).replace(/\uE002(\d+)\uE003/g, (_match, i: string) => code[Number(i)] ?? "");
}

/** Removing a marker can leave a space or a separating comma behind. */
function repairSpacing(text: string): string {
  return text
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/,\s*(?=[.,;:!?]|$)/g, "")
    .replace(/(\S)[ \t]{2,}/g, "$1 ") // not at a line's start: that is a nested list
    .trim();
}

export interface StrippedProvenance {
  clean: string;
  passageIds: string[];
}

export function stripProvenanceMarkers(text: string): StrippedProvenance {
  const passageIds = new Set<string>();
  const clean = outsideCode(text, (prose) =>
    repairSpacing(
      prose.replace(CITATION_RE, (marker) => {
        for (const id of citationIds(marker)) passageIds.add(id);
        return "";
      }),
    ),
  );
  return { clean, passageIds: [...passageIds] };
}

// A marker the model was still writing when its answer was cut off.
const UNFINISHED_MARKER_RE = /\[\[(?:p:?)?[0-9a-f-]*\]?$/i;

// One citation site: markers side by side, perhaps joined by commas.
const MARKER_RUN_RE = /\u0000[^\u0000]*\u0000(?:[ \t]*[,;]?[ \t]*\u0000[^\u0000]*\u0000)*/g;

/**
 * Keep each citation where the model put it, in one shape: [[p:<uuid>]].
 * Markers for passages that were not in memory, and markers without a usable
 * id, are removed. Spacing and punctuation are repaired as in
 * stripProvenanceMarkers, which turns the result into plain prose.
 */
export function normalizeProvenanceMarkers(
  text: string,
  allowedIds: Iterable<string>,
): string {
  const allowed = new Set([...allowedIds].map((id) => id.toLowerCase()));
  return outsideCode(text.replaceAll("\u0000", ""), (prose) =>
    repairSpacing(
      prose
        .replace(
          CITATION_RE,
          (marker) => `\u0000${citationIds(marker).filter((id) => allowed.has(id)).join(" ")}\u0000`,
        )
        .replace(UNFINISHED_MARKER_RE, "")
        .replace(MARKER_RUN_RE, (run) =>
          citationIds(run)
            .map((id) => `[[p:${id}]]`)
            .join(" "),
        ),
    ),
  );
}

/** Keep only citations to passages actually rendered as hydrated evidence. */
export function citationsInContext(
  citedPassageIds: string[],
  contextPassageIds: Iterable<string>,
): string[] {
  const allowed = new Set([...contextPassageIds].map((id) => id.toLowerCase()));
  return citedPassageIds.filter((id) => allowed.has(id.toLowerCase()));
}

/**
 * Router output parsing (§11 step 1). The router must return strict JSON;
 * models still wrap it in prose or fences often enough that we extract the
 * first JSON object/array before parsing. Returns [] on anything malformed —
 * the loop treats that as "no card coverage" and falls back to retrieval.
 */
export interface RouterPick {
  type: "card" | "work";
  id: string;
}

export function parseRouterPicks(raw: string): RouterPick[] {
  const start = raw.search(/[[{]/);
  if (start === -1) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, findJsonEnd(raw, start) + 1));
  } catch {
    return [];
  }
  const list = Array.isArray(parsed)
    ? parsed
    : ((parsed as Record<string, unknown>).items ?? []);
  if (!Array.isArray(list)) return [];
  return list.filter(
    (p): p is RouterPick =>
      typeof p === "object" &&
      p !== null &&
      ((p as RouterPick).type === "card" || (p as RouterPick).type === "work") &&
      typeof (p as RouterPick).id === "string",
  );
}

/** Index of the matching close bracket for the JSON value opening at `start`. */
function findJsonEnd(raw: string, start: number): number {
  const open = raw[start];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  let inString = false;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === open) {
      depth++;
    } else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return raw.length - 1;
}
