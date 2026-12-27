import { describeQuotes, type QuoteCheck } from "@/lib/workspace/quotes";

/**
 * What a word-for-word search found for an answer's quotations. A quiet line
 * under the answer, opened on demand. The answer itself is never changed.
 */
export function QuoteChecks({
  checks,
  onOpenPassage,
}: {
  checks: QuoteCheck[];
  onOpenPassage: (passageId: string) => void;
}) {
  if (checks.length === 0) return null;
  return (
    <details className="mt-3 text-[12px] text-ink-muted">
      <summary className="cursor-pointer hover:text-ink">
        Quotations: {describeQuotes(checks)}
      </summary>
      <ul className="mt-2 space-y-3 border-l border-structure-strong pl-4">
        {checks.map((check) => (
          <li key={check.quote}>
            <p className="line-clamp-2 font-corpus text-[14px] leading-snug text-ink">
              {check.quote}
            </p>
            <Verdict check={check} onOpenPassage={onOpenPassage} />
          </li>
        ))}
      </ul>
    </details>
  );
}

function Verdict({
  check: { status, passageId, label },
  onOpenPassage,
}: {
  check: QuoteCheck;
  onOpenPassage: (passageId: string) => void;
}) {
  if (status === "not_found") return <p className="mt-0.5">Not found in the texts</p>;
  if (status === "summary") {
    return <p className="mt-0.5">From a model-written summary, not the author</p>;
  }
  return (
    <p className="mt-0.5">
      Word for word
      {passageId && (
        <>
          {" · "}
          <button
            type="button"
            onClick={() => onOpenPassage(passageId)}
            className="underline decoration-structure-strong underline-offset-2 hover:text-ink"
          >
            {label}
          </button>
        </>
      )}
    </p>
  );
}
