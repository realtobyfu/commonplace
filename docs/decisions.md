# Decisions — HUMAN GATE outcomes

Every HUMAN GATE from the spec gets a dated, reasoned verdict here before the
dependent phase proceeds.

## Corpus scope amendments (2026-07-02, Tobias)

Amendments to the §8 source list after P1 fetch revealed gaps:

- **Schopenhauer trimmed** from 8 works to 3 (*World as Will and Idea* vol. 1,
  *The Wisdom of Life*, *Studies in Pessimism*). The Saunders "Essays" turned
  out to be seven separate Gutenberg volumes, putting one author at 34% of the
  corpus.
- **Hegel added via substitutes**: Wallace's *The Logic of Hegel* (#55108) and
  *Philosophy of Mind* (#39064). Sibree's *Philosophy of History* (the work
  the spec named) is not on Gutenberg; these are different works, flagged as
  substitutions in the manifest per §8.
- **Rousseau added** (not in the spec's original list): Cole's *The Social
  Contract & Discourses* and Foxley's *Emile* — both pre-1929 PD translations.
- **Kaufmann's Nietzsche translations rejected** — still in copyright; the PD
  Common/Zimmern/Samuel/Mencken translations stand. Heidegger and Horkheimer
  remain permanently excluded per §3.
- Net effect: six thinkers again (Plato, Nietzsche, Kant, Schopenhauer, Hegel,
  Rousseau), so the draft H7 promise line's "six thinkers" holds.

## H1 — Chunking scheme

**Status: DECIDED 2026-07-02 (Tobias).** Per-author logic stays — the preview
distributions showed the three strategies doing genuinely different work
(Republic exchanges clustering 600–900, Nietzsche aphorisms intact with wide
natural variance, Kant at the ~1000 treatise target), which one general
scheme would flatten. Two amendments from the preview review, both accepted:
(1) front matter — contents pages, title-page lines, and translator
introductions (Jowett's ~90k-word "Introduction and Analysis") — is skipped
via per-author `skipHeadings` patterns rather than chunked as body text, so
translator commentary can never carry an author's provenance chip; (2) single
paragraphs exceeding the soft cap are split at sentence boundaries instead of
shipping ~2000-token outliers.

## H2 — Progress design

**Status: DECIDED 2026-07-09 (Tobias).** Confirmed as-is. The working
position ships unchanged: reliability machinery invisible; domain-language
milestones ("Finished *The Republic* — 198 passages…"); works checklist,
milestone ticker, elapsed time, and running cost on the ingest screen; no
percentage bar. The single permitted failure surface — one quiet "resumed
after an interruption" note — was proven live by the P9 kill-test (SIGKILL
mid-summarization → restart → exactly one note, zero duplicate work, zero
retry exposure). The design was exercised across two full pack ingestions
before sign-off.

## H3 — Eviction policy

**Status: DECIDED 2026-07-04 (Tobias).** Agent-managed-with-user-override
stands as the model (agent plans loads/evictions each turn; pins are
inviolable; the user can pin/evict/hydrate anytime). The tunables are now
per-workspace settings (a jsonb column, editable in the memory-settings
drawer — gear icon in the panel header), not constants:

- **Token budget: 80,000** (the spec default). Behaved well in the live
  cross-thinker demo — enough headroom that compression only kicks in on a
  genuinely loaded conversation, which is the honest behavior.
- **Staleness weighting: 1.0** (balanced). `evictToFit` scores each
  candidate `staleness * weight − importance`; at 1.0 recency and importance
  trade off evenly. Lower it toward 0 to evict by importance regardless of
  age; raise it to let the stalest cards compress first. Kept balanced as the
  default; the knob exists for demoing the difference.
- **Permission before large loads:** see H5 — the agent does *not* ask by
  default (act-and-narrate).

The values are defaults, not locks — the drawer lets any of them be retuned
live and the change applies on the next turn.

## H4 — Ingestion model

**Status: DECIDED 2026-07-02 (Tobias).** Decided by cost fiat, not the §16
blind eval — "let's just use the cheaper option honestly." With Groq's
pricing, the entire model-comparison question stopped being worth its build
time: full-corpus ingestion on `llama-3.1-8b-instant` costs ~$0.30 and the
priciest job (synthesis on `gpt-oss-120b`) is ~1¢ a turn. Routes: summaries →
Groq `llama-3.1-8b-instant`; router → `openai/gpt-oss-20b`; concept cards,
starter prompts, synthesis → `openai/gpt-oss-120b`; embeddings → Ollama
`nomic-embed-text` (Groq has no embeddings endpoint). The §16 eval script is
waived; P3 is folded into P4. If summary quality disappoints at H2 review,
the eval can be resurrected — routing is config.

## Provider amendment — Groq replaces the Anthropic API (2026-07-02, Tobias)

The spec's §5/§15 paid route (Anthropic Haiku/Sonnet) is replaced by **Groq**
(OpenAI-compatible API, low per-token cost) for all paid jobs: router, concept
cards, starter prompts, synthesis. Reason: cost — the corpus is 1.75M words
and frontier-model synthesis pricing dominates the §15 budget. Ollama remains
the free local route for bulk summaries and embeddings (Groq serves no
embeddings endpoint). The provider abstraction in `lib/llm/` keeps Anthropic
re-enableable as config if quality demands it later; `MAX_SPEND_USD` applies
to Groq spend. Model choices per job come from `docs/ralph/groq-research.md`
plus the H4 eval.

## H5 — Interrupt policy

**Status: DECIDED 2026-07-04 (Tobias).** **Act-and-narrate is the default.**
When the router wants to bring in a whole work mid-conversation, the agent
just does it and narrates the load in the op feed — the memory panel is where
you watch what happened, and interrupting the conversation to ask permission
adds friction for little gain in the common case.

The pause-and-ask alternative is fully built and kept behind the workspace's
`askAboveTokens` setting (off by default = never ask). When a threshold is
set, a turn whose new hydration exceeds it emits an `interrupt` and persists
nothing until the user answers "Bring it in / Cancel" in the composer;
approval re-sends with a bypass flag. Verified live at a 2,000-token
threshold (a Plato question wanted the *justice* card + a Republic summary,
~12.5k tokens → paused → approved → completed). Left in the settings drawer
precisely so the portfolio walkthrough can demo both behaviors on demand.

## H6 — (reserved)

## H7 — Promise line

**Status: DECIDED 2026-07-09 (Tobias).** The draft is the final line:

> **"A commonplace book that reads for you — six thinkers, one working
> memory, watch it think."**

The spec's plan was ~10 candidates with a swap before any demo; Tobias
elected to keep the draft, which survived the whole build (it held through
the corpus rebalance that restored the sixth thinker, and it's what every
philosophy workspace row already carries). No config or data change needed.

## Working notes 2026-12: sources reaching the prompt (not yet reviewed by Tobias)

- **A long work is sampled evenly.** A hydrated work used to contribute its
  first 40 section summaries, so *The Republic* (198 sections) never got past
  its opening. It now contributes 40 sections spread from the first to the
  last. The cap stays at 40, so cost is about the same. What is lost: 40
  consecutive sections follow an argument more closely than 40 spread ones.
  The work overlay now lists every section; the memory-card drill-down still
  shows only what is in context.
- **Keyword search is ranked.** Without an embedding model, routing searched
  for the four longest words of the question and took matches in no particular
  order. It now drops question words, matches authors and titles as well as
  summaries, and orders by how much matches. Retrieval uses the same terms.
  The router is offered up to 20 cards, because it sees only their titles.
  `eval/retrieval.ts` calls the same function.
- **A follow-up can see the question before it.** Up to two earlier exchanges
  go into the prompt after working memory, marked as context and not as
  evidence, under 1,500 tokens in total. A question that points back ("which
  of these") or has fewer than two content words is searched for together with
  the question before it. A first question produces the same prompt as before.
- **One token counter.** The planner now counts the exact block that goes into
  the prompt, with the counter that the prompt budget uses. Items cost about
  17% more than under the old estimate, so the same budget holds a little
  less, and an ask-before-loading threshold is reached a little sooner. An
  item that still does not fit is named in the activity timeline.
- **Not tested:** whether answers are better. No model key was available, so
  only the selection was checked, on the real corpus with the opening of each
  passage standing in for its summary. Answers already stored do not change
  until the question is asked again.

## Working notes 2026-12: quotations and citations (not yet reviewed by Tobias)

Counts were taken on 2026-12-27 from the 22 answers stored on the live site: 9
have at least one stored source, and one more cites only inside its text. Of 35 quoted spans of 30 or more characters, 11 are
in the corpus once case and punctuation are ignored. The check described below
leaves out short quotations, repeats, work titles and the reader's own words.
It finds 10 of 31.

- **Why quotations failed.** Section summaries, which a model wrote, carried the
  same `[p:ID]` marker as passages, and the system prompt said that everything
  in memory was quoted. The model then presented summaries as the author's
  words. The summary block and both packs' prompts now say what may be quoted.
- **Citations stay in the sentence.** They were removed when an answer finished,
  which left only a list of sources at the end. The stored answer now keeps
  `[[p:uuid]]` where the model put it, for passages that were in memory only.
  Other markers are still removed. Most older answers have none and look as
  before. The first stored Swift answer still held 11 in a form the page did not
  recognise, `[[p:uuid] §0]`, and showed the raw ids. One pattern now covers the
  stored text and the page, and those show as chips. That answer predates the
  record of what was in memory, so its citations were never checked against it.
- **Code in an answer is left alone.** Cleaning up markers also removed `[[Int]]`
  and all indentation from Swift code. Code is now skipped, by the quotation
  check too, and fenced code is shown as a block.
- **Quotations are checked without a model.** Each is searched for word for word
  in the passages, then in the summaries and cards. The result is one line under
  the answer. The answer itself is not changed or hidden, so a reader sees both.
  An answer that cites nothing says "No passages cited."
- **What it does not show.** A match proves that the words are in the text. It
  does not prove that the answer interprets them correctly, or attributes them
  to the right author. "Not found" can also mean a small slip in copying.
- **Claims corrected.** The home page and the README no longer say that every
  answer or claim is cited.
- **Not tested:** whether the new prompt wording reduces misquotation. That needs
  a model key. `pnpm tsx eval/quotes.ts` gives the number to compare.

## Working notes 2026-12: turn reliability (not yet reviewed by Tobias)

- **A memory conflict is retried, not reported.** Pinning a card while the
  router was working made the turn fail, and the question was lost. Memory is
  now read after routing, and reading, planning and saving run again if another
  change lands in between, up to three times. That step only does arithmetic
  and database work, so repeating it costs nothing. The question is stored once
  and no model call is repeated. The reader's own memory changes use the same
  retry.
- **A turn outlives its connection.** Closing the tab used to discard the
  answer. The turn now runs to its end and stores its frames. If only the
  connection drops, the page fetches the missing frames, for up to two minutes,
  before it says that anything failed.
- **An unfinished answer is not stored.** A stream that ends without a finish
  reason, or with no text, is a failure. An answer that reached the output
  limit is kept and says that it was cut short. The cost is recorded in every
  case, by estimate if the provider sent no counts. The estimate leaves out
  hidden reasoning, so it is low.
- **Readers see one of three fixed sentences.** Raw errors go to the server log
  only. "Try again" starts a new turn. The failed turn's question stays stored,
  so after a reload the question can appear twice.
- **Input is checked first.** Malformed ids and bodies get a 400, unknown
  workspaces a 404, before anything is written. Questions are limited to 2,000
  characters: about 500 tokens, far above any stored question, and low enough
  that a question cannot crowd out the evidence.
- **A spending cap that is not a number falls back to 25.** `MAX_SPEND_USD=$5`
  used to switch the cap off. 0 now means no paid calls.
- **Not changed:** asking, pinning and settings stay open on the hosted demo.

## Working notes 2026-12: first screen and narrow layout (not yet reviewed by Tobias)

- **A finished conversation opens at its first question.** It used to open at
  the end of the last answer, which makes no sense without what came before.
  Sending a question turns following on, and scrolling up turns it off. A
  "Latest answer" button covers returning readers. Rejected: keeping the scroll
  at the end.
- **Counts say what is in the prompt.** A card shows "8 of 40 passages", because
  at most 8 are loaded, and a work shows "40 of 198 sections". Compressed items
  show no count. The home page counts loaded and compressed items separately,
  and only the loaded ones are green.
- **Pinned and compressed are separate facts.** A pinned card that is compressed
  now looks compressed, keeps its pin mark, and can be hydrated.
- **Dates.** Ages give way to a date after six days. The memory panel and home
  page use UTC, so that the server and the browser agree. The activity timeline
  loads later and uses the reader's own time zone, so near midnight the two can
  differ by a day.
- **Contrast.** All text tones reach 4.5:1 on both paper colours, and a test
  reads the tokens to keep it so. `ink-faint` became `#5f656c`.
- **Below 1024px one surface shows at a time**, with a switch for conversation,
  memory and shelf. The memory percentage stays in the switch, since memory is
  the point of the page. Rejected: a separate phone design, which the spec does
  not ask for. From 1024px the three columns are unchanged.
- **Citation previews on hover are off below 1024px.** They are wider than the
  space there, and a tap opens the passage.
- **Trace links appear only with `NEXT_PUBLIC_TRACE_BASE_URL` set.** They used to
  point at localhost, on the live demo too.

## Working notes 2026-12: names and spacing (not yet reviewed by Tobias)

- **Thin spaces are widened on screen.** The model writes U+202F, a narrow
  no-break space, between words: 106 times in 6 of the 7 stored live
  conversations. The fonts draw it so thin that "Will to Power" read as one
  word. The page now shows an ordinary no-break space. Code, stored answers and
  citation parsing are unchanged. Rejected: cleaning the stored text, because a
  display change is easier to undo.
- **A line of only `---` is a thin line.** It used to appear as three hyphens.
- **Compressed cards show their name.** These are the items the model let go, so
  the name matters most there. It wraps to two lines, and pin and hydrate became
  icons that name the card for screen readers and in a tooltip. Loaded cards
  keep their word labels. A longer name is cut after two lines and is complete
  in the tooltip.
- **Authors stored as slugs are shown as names.** "john-mccall" reads "John
  McCall". The rule fits all authors in the Swift manifest, and a test checks
  that. A name that already has a capital letter is not changed. The ingestion
  screen uses it too.

## Working notes 2026-12: memory replay (not yet reviewed by Tobias)

- **Memory can be stepped through.** A conversation opens at its first question,
  but the panel shows memory after the last one, so nothing moved for a visitor.
  The panel can now show memory at each question. The activity log already held
  what is needed, so there is no schema change and no model call.
- **What a step means.** Step N is memory as it was for answer N: every logged op
  up to the time that answer was stored. A change the reader made between two
  questions belongs to the later one, and a change after the last answer only to
  the present. If a reader changes memory while an answer is being written, the
  step includes that change although the answer did not use it.
- **The honesty check.** The whole log is replayed and compared with the stored
  working set, pins included. If anything differs, or the log has more than 500
  ops, the page shows no history at all. Rejected: showing the part that fits,
  because a reader could not tell which part is wrong.
- **What is not shown.** The log has no sizes, so the past has no percentage and
  no token count, and the page says so. It has no passage counts either, because
  sampling has changed since. The past cannot be edited: any change, and any new
  question, first returns the panel to the present.
- **The home page links to one conversation**, the one where the model compressed
  the most over at least two questions. It opens at question 1, and on a phone on
  the memory surface. The link does not run the honesty check itself. If the
  check fails, the conversation opens as usual.
- **Rejected: opening every conversation in the past.** The present is what the
  next question will use, so it stays the default and is always one click away.

## Working notes 2026-12: README and checks on GitHub (not yet reviewed by Tobias)

- **The README shows the product and the core code first.** The screenshot is a
  production build with a stored conversation, not a staged one. "Where to look"
  names seven places in the code. Build-phase names were replaced with plain
  words.
- **A workflow runs the same checks as `README.md` lists**, against an empty
  Postgres with pgvector, without secrets and with read-only permissions. It
  creates the vector extension from `docker/init.sql`, because the migrations
  expect it. The test step fails if any test is skipped, since the database tests
  skip themselves without a local database.
- **It has not run on GitHub yet.** Its commands were run in order on a clean copy
  against a new, empty database, and all passed. The actions themselves (checkout,
  pnpm, Node) were only checked to exist. Pushing the file needs a GitHub
  credential that may change workflow files. There is no status badge until it
  has run.
- **The `eval-ingestion` script was removed from `package.json`.** Its file never
  existed, and H4 records that eval as waived.

## Working notes 2026-12: what gets compressed first (not yet reviewed by Tobias)

- **Importance had no effect.** H3 describes a trade-off between age and
  importance, but every stored item was loaded with an importance of 1. Without
  an embedding model there is no relevance either, so only age was left. With a
  staleness weighting of 0, the order of random ids decided.
- **Importance now comes from the kind of item.** A concept card counts 2, a work
  or a passage 1. These are the values that `loop.ts` already gave to newly loaded
  items, where they were lost as soon as the item was stored. One function,
  `importanceOf`, now holds them. At the default weighting, a card therefore
  outlasts a work that has gone unused for the same time. One more turn without
  use makes them equal, and then the card, which is the older one, goes first.
- **Ties go by age.** On equal scores the item untouched for longer is compressed
  first, and the id only decides after that.
- **The reason names what was loaded.** It could say that room was needed for an
  item that was already in memory. It now names the first item that this step
  loaded. If nothing was loaded, it ends "to fit the budget."
- **Nothing stored is changed.** Reasons already in the activity log keep their
  wording. None of those in the local copy names an item that was already loaded.
- **H3 is not changed.** This makes it work as it was decided. The settings drawer
  now describes the weightings in the same terms, and says that relevance needs
  an embedding model.
- **Rejected: storing an importance for each item.** It would allow finer values
  but needs a database migration, and nothing sets such values yet.

## Working notes 2026-12: the way in (not yet reviewed by Tobias)

- **The home page opens one question.** It used to open question 1 of the
  conversation with the most compressions. On the live site that answer cites
  nothing and says that it cannot quote Plato. The link now opens at one question
  and shows it. `?replay=N` opens any conversation at question N. This replaces
  the rule for the home page link in the memory replay note.
- **How the question is chosen.** It needs at least one stored citation, at least
  one item that the model compressed for it, and a conversation with two or more
  questions. Most citations win, then most compressions, then the newest
  conversation, then the later question. If none qualifies, there is no link.
- **Only changes made during the turn count.** When a reader hydrated an item,
  older versions logged the items it pushed out as the model's own work. Those
  rows lie after an answer, so counting between a question and its answer leaves
  them out.
- **Citations stand in for the quality of the answer.** They are what is stored,
  and they need no model. They show which passages the model named. They do not
  prove that the answer is right or that the passages support it. The question
  chosen today was answered on 2026-07-17, a day before citations were first
  checked against memory, so nothing on record proves that its 8 passages were
  in memory either.
- **Shared links have a preview.** Its title and description are the page's own.
  The picture, `app/opengraph-image.png`, is a real screenshot of the memory panel
  at that question, beside a title. It is a fixed file. It must be made again if
  the panel changes, and it does not follow the choice above.
- **The footer links to the source code.** Nothing in the app did before.
- **Two documents were corrected.** The demo script no longer says that every
  claim is linked, and the portfolio briefing no longer calls H2 and H7 open.

## Working notes 2026-12: layers and the keyboard (not yet reviewed by Tobias)

- **One stack for everything that opens above the workspace.** The passage and
  work sheets each listened for Escape. The three drawers ignored it and left
  focus on the button they covered. All five now share one stack and one
  listener. A layer takes focus when it opens, Escape closes the one opened last,
  and focus goes back to the element that opened it. A reader who has clicked
  elsewhere keeps their place. A held Escape key closes one layer, not all.
  A passage that is still loading when its sheet or the library closes no longer
  opens afterwards.
- **Only the two sheets keep Tab inside.** They dim the page and block it, so focus
  behind them would be lost. The page beside a drawer stays usable, so Tab can
  leave a drawer.
- **One drawer at a time.** The drawers share the right edge, so a second one hid
  the first, which was still open underneath.
- **The passage text can take focus**, so that a long passage can be scrolled with
  the keyboard.
- **Settings have names.** Every slider and the switch are tied to their label, hint
  and value. Escape discards changes that were not applied, as the close button
  does.
- **Rejected: the native `<dialog>` element.** Its top layer and its handling of
  Escape would do much of this. It also changes how all five layers are mounted
  and stacked, which is a larger change to review.
