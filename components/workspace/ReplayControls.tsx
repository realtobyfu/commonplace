"use client";

import { useEffect, useRef } from "react";

/**
 * Steps the memory panel through the conversation's questions. The present is
 * null, and is one click away from every step.
 */
export function ReplayControls({
  step,
  stepCount,
  onStep,
}: {
  step: number | null;
  stepCount: number;
  onStep: (step: number | null) => void;
}) {
  const openRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const keepFocus = useRef(false);
  const inPast = step !== null;

  // Entering and leaving the past swaps the buttons. The one that was pressed
  // is gone then, so focus moves to its successor.
  useEffect(() => {
    if (!keepFocus.current) return;
    keepFocus.current = false;
    (inPast ? nextRef : openRef).current?.focus();
  }, [inPast]);

  const go = (next: number | null) => {
    keepFocus.current = (next === null) === inPast;
    onStep(next);
  };

  if (step === null) {
    return (
      <button
        ref={openRef}
        type="button"
        onClick={() => go(0)}
        className="btn-ghost -ml-2 h-7 underline decoration-structure-strong underline-offset-4"
      >
        See memory at each question
      </button>
    );
  }

  const isFirst = step === 0;
  const isLast = step === stepCount - 1;
  const arrow =
    "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors";
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        // Not `disabled`, which would drop the keyboard focus.
        aria-disabled={isFirst}
        onClick={() => !isFirst && go(step - 1)}
        aria-label="Previous question"
        title="Previous question"
        className={`${arrow} -ml-1.5 ${isFirst ? "cursor-default opacity-40" : "hover:bg-paper hover:text-ink"}`}
      >
        <Arrow path="m15 6-6 6 6 6" />
      </button>
      <span aria-live="polite" className="mx-1 text-[12px] text-ink">
        Question {step + 1} of {stepCount}
      </span>
      <button
        ref={nextRef}
        type="button"
        onClick={() => go(isLast ? null : step + 1)}
        aria-label={isLast ? "Next: back to now" : "Next question"}
        title={isLast ? "Back to now" : "Next question"}
        className={`${arrow} hover:bg-paper hover:text-ink`}
      >
        <Arrow path="m9 6 6 6-6 6" />
      </button>
      <button type="button" onClick={() => go(null)} className="btn-secondary ml-auto h-7 py-0">
        Back to now
      </button>
    </div>
  );
}

function Arrow({ path }: { path: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}
