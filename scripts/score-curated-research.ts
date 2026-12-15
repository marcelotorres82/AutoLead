/**
 * Scores accounts researched on the open web (no paid API) with the same
 * evidence-first and ICP rules the agents use. Reads a JSON file, writes nothing
 * to the database.
 *
 *   npx tsx scripts/score-curated-research.ts pesquisa.json
 *   npx tsx scripts/score-curated-research.ts pesquisa.json --out resultado.json
 *
 * File format: see curatedResearchFileSchema in src/lib/curated-research.ts.
 * Each source needs a literal excerpt of the page and a claim copied from it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  curatedResearchFileSchema,
  scoreCuratedResearch,
} from "@/lib/curated-research";

function main() {
  const args = process.argv.slice(2);
  const input = args.find((arg) => !arg.startsWith("--"));
  const outIndex = args.indexOf("--out");
  const out = outIndex >= 0 ? args[outIndex + 1] : undefined;
  if (!input) {
    console.error(
      "Uso: npx tsx scripts/score-curated-research.ts pesquisa.json [--out resultado.json]",
    );
    process.exit(1);
  }
  const parsed = curatedResearchFileSchema.safeParse(
    JSON.parse(readFileSync(input, "utf8")),
  );
  if (!parsed.success) {
    console.error("Arquivo inválido:");
    for (const issue of parsed.error.issues) {
      console.error(`- ${issue.path.join(".")}: ${issue.message}`);
    }
    process.exit(1);
  }
  const results = scoreCuratedResearch(parsed.data);
  console.table(
    results.map((item) => ({
      conta: item.name,
      solucao: item.recommendedSolution,
      oportunidade: item.scores.opportunityScore,
      confianca: item.scores.confidenceScore,
      icp: item.purchaseFitScore,
      evidencias: item.scores.evidenceCount,
      status: item.qualificationStatus,
      waap: item.productFit.products.WAAP.status,
      api: item.productFit.products["API Security"].status,
      guardicore: item.productFit.products.Guardicore.status,
      workforce: item.productFit.products["Workforce Protector"].status,
    })),
  );
  for (const item of results.filter((result) => !result.eligible)) {
    console.log(`\n${item.name}: ${item.reasons.join(" | ")}`);
  }
  if (out) {
    writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
    console.log(`\nResultado salvo em ${out}`);
  }
}

main();
