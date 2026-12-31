import { describe, expect, it } from "vitest";
import type { AnalyzedCompany } from "@/lib/domain";
import { buildEvidenceRecord } from "@/lib/evidence-intelligence";
import { qualifyCompany } from "@/lib/high-precision";
import { evaluateProductFit } from "@/lib/product-fit";
import {
  geminiResponseJsonSchema,
  normalizeGeneratedScores,
} from "@/lib/providers/gemini";
import { researchSystemInstruction } from "@/lib/research-prompt";

const now = new Date("2026-12-30T12:00:00.000Z");
const url = "https://acme.com.br/relatorio";
const sentences = {
  headcount: "A Acme emprega 1.501 funcionários em operação própria.",
  servers: "O data center da Acme opera 50 servidores virtuais em produção.",
  users: "A Acme administra 1.000 usuários corporativos no diretório.",
  technology: "A Acme investiu em cloud para modernizar os sistemas internos.",
  growth: "A Acme inaugurou uma unidade e abriu vagas de engenharia.",
  roadmap: "O plano da Acme prevê investir em cloud ao longo de 2027.",
  web: "A Acme opera um e-commerce próprio em todo o Brasil.",
  api: "A Acme publica APIs próprias em produção para integração.",
};
const source = {
  title: "Relatório",
  url,
  content: Object.values(sentences).join(" "),
  publishedAt: "2026-10-01",
};

/** Resposta no formato do schema enviado ao Gemini ("none", "" e 0 = sem valor). */
function wire(quote: string, criterion = "none", headcount = 0) {
  return {
    kind: "fact",
    criterion,
    quote,
    headcount,
    content: "",
    sourceUrl: url,
  };
}

function normalize(evidence: unknown[]) {
  const batch = normalizeGeneratedScores(
    {
      companies: [
        { name: "Acme", tradeName: "Acme", domain: "acme.com.br", evidence },
      ],
    },
    [source],
  ) as { companies: AnalyzedCompany[] };
  return batch.companies[0];
}

describe("evidências devolvidas pela IA", () => {
  it("o schema do Gemini pede citação, critério e headcount", () => {
    const schema = JSON.stringify(geminiResponseJsonSchema());
    for (const field of ["quote", "criterion", "headcount"])
      expect(schema).toContain(`"${field}"`);
  });

  it("o prompt pede os dados decisivos de cada produto", () => {
    const prompt = researchSystemInstruction();
    for (const product of [
      "WAAP:",
      "API Security:",
      "Guardicore:",
      "Workforce Protector:",
    ])
      expect(prompt).toContain(product);
  });

  it("citações válidas chegam à qualificação e ao fit por produto", () => {
    const company = normalize([
      wire(sentences.headcount, "headcount", 1501),
      wire(sentences.technology, "technology"),
      wire(sentences.growth, "growth"),
      wire(sentences.roadmap, "roadmap"),
      wire(sentences.servers),
      wire(sentences.users),
    ]);
    expect(
      qualifyCompany({
        name: company.name,
        domain: company.domain,
        claims: company.evidence,
        sources: [source],
        now,
      }).reasons,
    ).toEqual([]);

    const fit = evaluateProductFit({
      evidence: company.evidence.map((item) =>
        buildEvidenceRecord({
          claim: item.quote ?? item.content,
          kind: item.kind,
          result: source,
          companyDomain: company.domain,
          now,
        }),
      ),
      icpScore: 50,
    });
    expect(fit.products.Guardicore.status).toBe("CONFIRMED");
    expect(fit.products["Workforce Protector"].status).toBe("CONFIRMED");
  });

  it("citação inventada é descartada e não vira evidência", () => {
    const company = normalize([
      wire(sentences.headcount, "headcount", 1501),
      wire("O data center da Acme opera 900 servidores virtuais em produção."),
    ]);
    expect(company.evidence).toHaveLength(1);
    expect(company.evidence[0].quote).toBe(sentences.headcount);
  });

  it("citação recusada com resumo mantém só o resumo, sem comprovar nada", () => {
    const company = normalize([
      {
        ...wire("A Acme possui 900 servidores virtuais em produção no Brasil."),
        content: "A empresa informa ter 900 servidores virtuais.",
      },
    ]);
    expect(company.evidence[0].quote).toBeNull();
    const record = buildEvidenceRecord({
      claim: company.evidence[0].content,
      kind: "fact",
      result: source,
      companyDomain: company.domain,
      now,
    });
    expect(record.verified).toBe(false);
  });

  it("frase literal sobre outra empresa não entra pelo resumo", () => {
    const rival = "A Beta opera 900 servidores virtuais em produção no Brasil.";
    const press = {
      title: "Notícia",
      url: "https://jornal.test/a",
      content: `${rival} A Acme cresceu.`,
    };
    for (const quote of [rival, ""]) {
      const batch = normalizeGeneratedScores(
        {
          companies: [
            {
              name: "Acme",
              domain: "acme.com.br",
              evidence: [
                { ...wire(quote), content: rival, sourceUrl: press.url },
              ],
            },
          ],
        },
        [press],
      ) as { companies: AnalyzedCompany[] };
      expect(JSON.stringify(batch.companies[0].evidence)).not.toContain("900");
    }
  });

  it("cabem os quatro critérios e os quatro dados de produto", () => {
    expect(researchSystemInstruction()).toContain("No máximo 8 evidências");
    const company = normalize([
      wire(sentences.headcount, "headcount", 1501),
      wire(sentences.technology, "technology"),
      wire(sentences.growth, "growth"),
      wire(sentences.roadmap, "roadmap"),
      wire(sentences.servers),
      wire(sentences.users),
      wire(sentences.web),
      wire(sentences.api),
    ]);
    expect(company.evidence.map((item) => item.quote).sort()).toEqual(
      Object.values(sentences).sort(),
    );
  });
});
