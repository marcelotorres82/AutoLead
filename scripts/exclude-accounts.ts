/**
 * Keeps accounts out of the daily lead queue until a date (companies.exclusion_until).
 *
 *   npx tsx scripts/exclude-accounts.ts contas.txt               # simulação, não grava nada
 *   npx tsx scripts/exclude-accounts.ts contas.txt --until 2027-06-30 --apply
 *
 * contas.txt: one name or domain per line; "#" starts a comment.
 * Matching is exact on the normalized name or domain; unmatched lines are reported.
 */
import "./load-next-env";

import { readFileSync } from "node:fs";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { companies } from "@/db/schema";
import {
  parseExclusionList,
  resolveExclusionUntil,
} from "@/lib/account-exclusions";
import { dateInSaoPaulo, normalizeDomain, normalizeName } from "@/lib/domain";

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith("--") && !/^\d{4}-\d{2}-\d{2}$/.test(arg));
const untilIndex = args.indexOf("--until");
const apply = args.includes("--apply");

if (!file) {
  console.error("Uso: tsx scripts/exclude-accounts.ts <arquivo.txt> [--until AAAA-MM-DD] [--apply]");
  process.exit(1);
}

const until = resolveExclusionUntil(
  untilIndex >= 0 ? args[untilIndex + 1] : undefined,
  dateInSaoPaulo(),
);
const entries = parseExclusionList(readFileSync(file, "utf8"));
const db = getDb();
const unmatched: string[] = [];
let matched = 0;

for (const entry of entries) {
  const condition =
    entry.kind === "domain"
      ? eq(companies.normalizedDomain, normalizeDomain(entry.raw))
      : eq(companies.normalizedName, normalizeName(entry.raw));
  const rows = await db
    .select({ id: companies.id, name: companies.name, exclusionUntil: companies.exclusionUntil })
    .from(companies)
    .where(and(isNull(companies.deletedAt), condition));
  if (!rows.length) {
    unmatched.push(entry.raw);
    continue;
  }
  for (const row of rows) {
    matched += 1;
    console.log(
      `${apply ? "EXCLUIR" : "SIMULAR"}: ${row.name} até ${until} (antes: ${row.exclusionUntil ?? "sem exclusão"})`,
    );
    if (apply) {
      await db
        .update(companies)
        .set({ exclusionUntil: until, updatedAt: new Date() })
        .where(eq(companies.id, row.id));
    }
  }
}

console.log(
  `${matched} conta(s) ${apply ? "excluída(s)" : "encontrada(s)"} até ${until}; ${unmatched.length} linha(s) sem correspondência.`,
);
for (const line of unmatched) console.log(`SEM CORRESPONDÊNCIA: ${line}`);
if (!apply) console.log("Simulação: nada foi gravado. Use --apply para gravar.");
process.exit(0);
