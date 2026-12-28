"use client";

import { useEffect } from "react";
import Link from "next/link";
import { NoticePage } from "@/components/NoticePage";

/** The message can hold internals, so it goes to the console, not the page. */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <NoticePage title="This page could not be opened.">
      <p>Something went wrong on our side. Trying again may help.</p>
      <div className="flex gap-3">
        <button type="button" onClick={reset} className="btn-primary">
          Try again
        </button>
        <Link href="/" className="btn-secondary">
          Go to the shelves
        </Link>
      </div>
    </NoticePage>
  );
}
