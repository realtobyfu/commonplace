import type { ReactNode } from "react";

/** A page with one thing to say, set like the home page's title page. */
export function NoticePage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center px-5 pt-16 pb-12 sm:px-8 sm:pt-24 text-center">
      <p className="font-mono text-[11px] font-medium tracking-[0.22em] text-ink-muted uppercase">
        Commonplace
      </p>
      <div aria-hidden="true" className="mt-7 flex w-44 items-center gap-3 text-ink-faint">
        <span className="h-px flex-1 bg-structure-strong" />
        <span className="font-corpus text-[15px]">§</span>
        <span className="h-px flex-1 bg-structure-strong" />
      </div>
      <h1 className="mt-7 font-corpus text-[36px] leading-[1.15] font-normal text-ink">{title}</h1>
      <div className="mt-6 flex max-w-[44ch] flex-col items-center gap-6 text-[14px] leading-relaxed text-ink-muted">
        {children}
      </div>
    </main>
  );
}
