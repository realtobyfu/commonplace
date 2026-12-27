"use client";

import { Fragment, type ReactNode } from "react";
import { isRule, widenThinSpaces } from "@/lib/workspace/displayText";
import { CITATION_RE, citationIds } from "@/lib/workspace/provenance";

/**
 * Lightweight markdown renderer for model-authored prose (§13.3). Answers,
 * card summaries, and starter prompts arrive as a markdown subset —
 * **bold**, *italic* / _italic_, `code`, ###/## headings, ordered and
 * unordered lists, > quotes, --- rules, ``` code blocks — which was previously shown raw. No external
 * dependency: the subset is small and the corpus voice depends on
 * controlling exactly how each piece renders.
 *
 * Citation tokens ([[p:UUID]] and the malformed shapes the model
 * improvises, e.g. "[[p:UUID]§0]" or "【p:30】") are lifted out of the
 * prose. When `renderCitation` is provided and the token carries a full
 * UUID, an inline chip is rendered at the citation site; otherwise the
 * token is hidden. A trailing half-typed token during streaming is hidden
 * until it completes.
 */

interface RichTextProps {
  text: string;
  /** Inline chip for a resolvable citation; return null to drop it. */
  renderCitation?: (passageId: string, key: string) => ReactNode;
  className?: string;
}

// A token still being streamed: an unclosed "[[…" at end of text.
const PARTIAL_CITE_RE = /\[\[[^\]]{0,200}$|\[p:[^\]]{0,200}$|【[^】]{0,200}$/;

type InlineNode =
  | { kind: "text"; value: string }
  | { kind: "bold"; children: InlineNode[] }
  | { kind: "italic"; children: InlineNode[] }
  | { kind: "code"; value: string }
  | { kind: "cite"; passageId: string };

// Stand-ins for lifted citations: private-use characters no prose contains.
const HELD_CITE_RE = /\uE000(\d+)\uE001/g;

/** Split inline markdown into nodes. Handles `code` first (its contents are
 *  verbatim), then **bold**, then *italic* / _italic_. Citations are held
 *  back until the emphasis is parsed, so one inside **bold** keeps its bold. */
function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  for (const part of text.split(/(`[^`]+`)/g)) {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      nodes.push({ kind: "code", value: part.slice(1, -1) });
      continue;
    }
    const cites: string[] = [];
    const held = part
      .replace(CITATION_RE, (marker) =>
        citationIds(marker)
          .map((id) => `\uE000${cites.push(id) - 1}\uE001`)
          .join(""),
      )
      .replace(PARTIAL_CITE_RE, ""); // hide a half-streamed trailing token
    nodes.push(...parseEmphasis(held, cites));
  }
  return nodes;
}

function parseEmphasis(text: string, cites: string[]): InlineNode[] {
  const nodes: InlineNode[] = [];
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  for (const part of parts) {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      nodes.push({ kind: "bold", children: parseItalic(part.slice(2, -2), cites) });
    } else {
      nodes.push(...parseItalic(part, cites));
    }
  }
  return nodes;
}

function parseItalic(text: string, cites: string[]): InlineNode[] {
  const nodes: InlineNode[] = [];
  const parts = text.split(/(\*[^*\s][^*]*\*|\b_[^_]+_\b)/g);
  for (const part of parts) {
    if (
      part.length > 2 &&
      ((part.startsWith("*") && part.endsWith("*")) ||
        (part.startsWith("_") && part.endsWith("_")))
    ) {
      nodes.push({ kind: "italic", children: placeCites(part.slice(1, -1), cites) });
    } else {
      nodes.push(...placeCites(part, cites));
    }
  }
  return nodes;
}

/** Plain text with its held citations put back. */
function placeCites(text: string, cites: string[]): InlineNode[] {
  // split() with one group alternates text and captured index.
  return text.split(HELD_CITE_RE).flatMap((part, i): InlineNode[] => {
    if (i % 2 === 0) return part ? [{ kind: "text", value: part }] : [];
    const passageId = cites[Number(part)];
    return passageId ? [{ kind: "cite", passageId }] : [];
  });
}

function InlineNodes({
  nodes,
  renderCitation,
  keyPrefix,
}: {
  nodes: InlineNode[];
  renderCitation?: RichTextProps["renderCitation"];
  keyPrefix: string;
}) {
  return (
    <>
      {nodes.map((n, i) => {
        const key = `${keyPrefix}-${i}`;
        switch (n.kind) {
          case "text":
            return <Fragment key={key}>{widenThinSpaces(n.value)}</Fragment>;
          case "bold":
            return (
              <strong key={key} className="font-semibold">
                <InlineNodes nodes={n.children} renderCitation={renderCitation} keyPrefix={key} />
              </strong>
            );
          case "italic":
            return (
              <em key={key} className="font-corpus">
                <InlineNodes nodes={n.children} renderCitation={renderCitation} keyPrefix={key} />
              </em>
            );
          case "code":
            return (
              <code
                key={key}
                className="rounded bg-ink/[0.06] px-1 py-0.5 font-mono text-[0.85em]"
              >
                {n.value}
              </code>
            );
          case "cite":
            return renderCitation ? (
              <Fragment key={key}>{renderCitation(n.passageId, key)}</Fragment>
            ) : null;
        }
      })}
    </>
  );
}

type Block =
  | { kind: "p"; text: string }
  | { kind: "h"; depth: number; text: string }
  | { kind: "quote"; text: string }
  | { kind: "code"; text: string }
  | { kind: "rule" }
  | { kind: "ol"; start: number; items: string[] }
  | { kind: "ul"; items: string[] }
  | { kind: "table"; rows: string[][]; hasHeader: boolean };

/** A `| … | … |` table row's cells. */
function splitTableRow(inner: string): string[] {
  return inner.split("|").map((c) => c.trim());
}

/** The `|---|:---:|` alignment row between a table's header and body. */
function isSeparatorCells(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
}

function parseBlocks(text: string): Block[] {
  const lines = text.split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) {
      blocks.push({ kind: "p", text: para.join("\n") });
      para = [];
    }
  };
  let fence: string[] | null = null;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      flush();
      if (fence) blocks.push({ kind: "code", text: fence.join("\n") });
      fence = fence ? null : [];
      continue;
    }
    if (fence) {
      fence.push(line);
      continue;
    }
    if (isRule(line)) {
      flush();
      blocks.push({ kind: "rule" });
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    // Models often mark section headings as a lone fully-bold line instead
    // of ###. Without this, a bold heading directly after a list is
    // swallowed by the wrapped-line continuation below and glued onto the
    // last item mid-sentence.
    const boldHeading = line.match(/^\s*\*\*([^*]+)\*\*:?\s*$/);
    const tableRow = line.match(/^\s*\|(.+)\|\s*$/);
    const olItem = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    const ulItem = line.match(/^\s*[-•*]\s+(.*)$/);
    const quote = line.match(/^>\s?(.*)$/);
    // noUncheckedIndexedAccess: the groups are structurally guaranteed by
    // each regex (no optional groups), so default to "" rather than assert.
    if (heading) {
      flush();
      blocks.push({
        kind: "h",
        depth: (heading[1] ?? "#").length,
        text: heading[2] ?? "",
      });
    } else if (boldHeading) {
      flush();
      blocks.push({ kind: "h", depth: 3, text: boldHeading[1] ?? "" });
    } else if (tableRow) {
      flush();
      const cells = splitTableRow(tableRow[1] ?? "");
      const isSep = isSeparatorCells(cells);
      const last = blocks[blocks.length - 1];
      if (last?.kind === "table") {
        if (isSep) {
          if (last.rows.length === 1) last.hasHeader = true;
        } else {
          last.rows.push(cells);
        }
      } else if (!isSep) {
        blocks.push({ kind: "table", rows: [cells], hasHeader: false });
      }
    } else if (olItem) {
      flush();
      const item = olItem[2] ?? "";
      const last = blocks[blocks.length - 1];
      if (last?.kind === "ol") last.items.push(item);
      else blocks.push({ kind: "ol", start: Number(olItem[1]), items: [item] });
    } else if (ulItem) {
      flush();
      const item = ulItem[1] ?? "";
      const last = blocks[blocks.length - 1];
      if (last?.kind === "ul") last.items.push(item);
      else blocks.push({ kind: "ul", items: [item] });
    } else if (quote) {
      flush();
      const quoted = quote[1] ?? "";
      const last = blocks[blocks.length - 1];
      if (last?.kind === "quote") last.text += `\n${quoted}`;
      else blocks.push({ kind: "quote", text: quoted });
    } else if (line.trim() === "") {
      flush();
    } else {
      // Continuation of the previous list item (wrapped line)?
      const last = blocks[blocks.length - 1];
      if (para.length === 0 && (last?.kind === "ol" || last?.kind === "ul")) {
        last.items[last.items.length - 1] += ` ${line.trim()}`;
      } else {
        para.push(line);
      }
    }
  }
  // Still open: the answer is streaming, or was cut short.
  if (fence?.length) blocks.push({ kind: "code", text: fence.join("\n") });
  flush();
  return blocks;
}

export function RichText({ text, renderCitation, className }: RichTextProps) {
  const blocks = parseBlocks(text);
  return (
    <div className={className}>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "h":
            return (
              <p
                key={i}
                className="mt-5 mb-2 font-ui text-[13px] font-semibold tracking-[0.02em] text-ink first:mt-0"
              >
                <InlineNodes nodes={parseInline(b.text)} renderCitation={renderCitation} keyPrefix={`h${i}`} />
              </p>
            );
          case "quote":
            return (
              <blockquote
                key={i}
                className="my-3 border-l-2 border-structure-strong pl-4 text-ink-muted italic"
              >
                <InlineNodes nodes={parseInline(b.text)} renderCitation={renderCitation} keyPrefix={`q${i}`} />
              </blockquote>
            );
          case "code":
            return (
              <pre
                key={i}
                className="my-4 overflow-x-auto rounded bg-ink/[0.06] px-3.5 py-3 font-mono text-[12.5px] leading-relaxed"
              >
                {b.text}
              </pre>
            );
          case "rule":
            return <hr key={i} className="my-6 border-structure" />;
          case "ol":
            return (
              <ol
                key={i}
                start={b.start}
                className="my-3 list-decimal space-y-2 pl-6 marker:font-mono marker:text-[0.8em] marker:text-ink-faint"
              >
                {b.items.map((item, j) => (
                  <li key={j}>
                    <InlineNodes nodes={parseInline(item)} renderCitation={renderCitation} keyPrefix={`o${i}-${j}`} />
                  </li>
                ))}
              </ol>
            );
          case "ul":
            return (
              <ul
                key={i}
                className="my-3 list-disc space-y-2 pl-6 marker:text-ink-faint"
              >
                {b.items.map((item, j) => (
                  <li key={j}>
                    <InlineNodes nodes={parseInline(item)} renderCitation={renderCitation} keyPrefix={`u${i}-${j}`} />
                  </li>
                ))}
              </ul>
            );
          case "table": {
            const head = b.hasHeader ? b.rows[0] : undefined;
            const body = b.hasHeader ? b.rows.slice(1) : b.rows;
            return (
              // Wide comparative tables scroll in place rather than
              // stretching the message column.
              <div key={i} className="my-4 overflow-x-auto">
                <table className="w-full border-collapse text-[0.88em] leading-normal">
                  {head && (
                    <thead>
                      <tr>
                        {head.map((cell, j) => (
                          <th
                            key={j}
                            className="border-b border-structure-strong px-3 py-1.5 text-left align-bottom font-ui text-[12px] font-semibold tracking-[0.02em] text-ink first:pl-0 last:pr-0"
                          >
                            <InlineNodes nodes={parseInline(cell)} renderCitation={renderCitation} keyPrefix={`t${i}h${j}`} />
                          </th>
                        ))}
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {body.map((row, r) => (
                      <tr key={r} className="border-b border-structure last:border-b-0">
                        {row.map((cell, j) => (
                          <td key={j} className="px-3 py-2 align-top first:pl-0 last:pr-0">
                            <InlineNodes nodes={parseInline(cell)} renderCitation={renderCitation} keyPrefix={`t${i}r${r}c${j}`} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }
          case "p":
            return (
              <p key={i} className="my-3 whitespace-pre-wrap first:mt-0 last:mb-0">
                <InlineNodes nodes={parseInline(b.text)} renderCitation={renderCitation} keyPrefix={`p${i}`} />
              </p>
            );
        }
      })}
    </div>
  );
}
