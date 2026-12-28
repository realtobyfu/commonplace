/**
 * Quotation check (offline). Counts how many quotations in stored answers are
 * in the texts word for word. Needs a database, but no model and no API key.
 *
 *   pnpm tsx eval/quotes.ts            # all workspaces
 *   pnpm tsx eval/quotes.ts <wsId>     # one workspace
 *
 * It runs the same functions as the workspace page (lib/workspace/quotes.ts),
 * on the latest messages of each workspace. A match shows that the words are
 * the author's, not that the answer interprets them correctly.
 */
try {
  process.loadEnvFile(".env");
} catch {
  // no .env — defaults apply
}

import { db, schema } from "../lib/db";
import { isUuid } from "../lib/validation";
import { checkWorkspaceQuotes } from "../lib/workspace/quoteChecks";

async function main() {
  const only = process.argv[2];
  if (only !== undefined && !isUuid(only)) throw new Error(`Not a workspace id: ${only}`);
  const ids = only
    ? [only]
    : (await db.select({ id: schema.workspaces.id }).from(schema.workspaces)).map((w) => w.id);

  let answers = 0;
  let quoting = 0;
  const counts = { verbatim: 0, summary: 0, not_found: 0 };
  for (const id of ids) {
    const checked = await checkWorkspaceQuotes(id);
    if (!checked) throw new Error(`Unknown workspace: ${id}`);
    for (const checks of Object.values(checked)) {
      answers++;
      if (checks.length > 0) quoting++;
      for (const { status, quote } of checks) {
        counts[status]++;
        if (status !== "verbatim") console.log(`  ${status.padEnd(10)} ${quote.slice(0, 90)}`);
      }
    }
  }

  const total = counts.verbatim + counts.summary + counts.not_found;
  const rate = total === 0 ? "n/a" : `${((100 * counts.verbatim) / total).toFixed(0)}%`;
  console.log(`\n  answers                 ${answers} (${quoting} with quotations)`);
  console.log(`  quotations checked      ${total}`);
  console.log(`  word for word           ${counts.verbatim}  (${rate})`);
  console.log(`  model-written summary   ${counts.summary}`);
  console.log(`  not found               ${counts.not_found}\n`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
