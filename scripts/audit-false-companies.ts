/**
 * Lista empresas já salvas que parecem ter vindo de páginas que não são
 * empresas (fórum, pergunta, página de serviço, domínio estrangeiro, título
 * de página usado como nome). SÓ LÊ: não apaga nem altera nada.
 *
 *   npx tsx scripts/audit-false-companies.ts
 *   npx tsx scripts/audit-false-companies.ts --csv > suspeitas.csv
 */
import "./load-next-env";

import { isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { companies } from "@/db/schema";
import { auditStoredCompany } from "@/lib/discovery-source-filter";

const csv = process.argv.includes("--csv");
const db = getDb();
const rows = await db
  .select({
    id: companies.id,
    name: companies.name,
    domain: companies.domain,
    description: companies.description,
    status: companies.status,
    score: companies.score,
    analysisMetadata: companies.analysisMetadata,
  })
  .from(companies)
  .where(isNull(companies.deletedAt));

const suspects = rows
  .map((row) => {
    const metadata = (row.analysisMetadata ?? {}) as {
      classificationSourceUrl?: string;
    };
    const audit = auditStoredCompany({
      name: row.name,
      domain: row.domain,
      description: row.description,
      sourceUrl: metadata.classificationSourceUrl,
    });
    return { ...row, ...audit };
  })
  .filter((row) => row.suspect);

const byReason = new Map<string, number>();
for (const row of suspects)
  for (const reason of row.reasons)
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);

if (csv) {
  const quote = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  console.log("id,nome,dominio,status,score,motivos");
  for (const row of suspects)
    console.log(
      [row.id, row.name, row.domain, row.status, row.score, row.reasons.join("|")]
        .map(quote)
        .join(","),
    );
} else {
  console.log(`${suspects.length} suspeita(s) de ${rows.length} empresa(s) ativas.`);
  for (const [reason, count] of [...byReason].sort((a, b) => b[1] - a[1]))
    console.log(`  ${reason}: ${count}`);
  for (const row of suspects.slice(0, 50))
    console.log(`- ${row.name} (${row.domain ?? "sem domínio"}) [${row.status}] ${row.reasons.join(", ")}`);
  if (suspects.length > 50) console.log(`… e mais ${suspects.length - 50}. Use --csv para a lista completa.`);
  console.log("Somente leitura: nada foi alterado.");
}
process.exit(0);
