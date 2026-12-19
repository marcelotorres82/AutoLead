import { drizzle } from "drizzle-orm/pg-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { AnalyzedCompany } from "@/lib/domain";
import type { SearchResult } from "@/lib/providers/types";

/**
 * Regressão (#4, backlog): `persistAnalyzedCompanies` gravava empresa, scores,
 * evidências e vínculo com a execução em INSERTs separados. Uma falha no meio
 * deixava empresa sem scores/evidências. Agora tudo vai num único `db.batch`,
 * que no driver neon-http roda como transação.
 */

type Query = { sql: string; params: unknown[] };
const directQueries: Query[] = [];
const batchCalls: Query[][] = [];
/** Tabelas com linhas efetivamente confirmadas (fora de batch = autocommit). */
const committed: string[] = [];
/** Simula erro do banco ao inserir nesta tabela (ex.: violação de constraint). */
let failOnTable: string | null = null;

const tableOf = (sql: string) => sql.match(/insert into "([a-z_]+)"/i)?.[1];

function execute(query: Query, sink: string[]) {
  const table = tableOf(query.sql);
  if (table && table === failOnTable)
    throw new Error(`falha simulada ao inserir em ${table}`);
  if (table) sink.push(table);
}

const proxy = drizzle(
  async (sql, params) => {
    const query = { sql, params };
    directQueries.push(query);
    execute(query, committed);
    if (/from "verticals"/i.test(sql)) return { rows: [["vert-1", "Retail"]] };
    // Mantém o caminho antigo (INSERT ... RETURNING) exercitável na regressão.
    if (/insert into "companies"/i.test(sql))
      return { rows: [["22222222-2222-4222-8222-222222222222"]] };
    if (/insert into "sources"/i.test(sql))
      return { rows: [["00000000-0000-4000-8000-000000000001"]] };
    return { rows: [] };
  },
  { schema },
);

// Modela a semântica do batch do neon-http: transação única, tudo ou nada.
const db = Object.assign(proxy, {
  batch: async (items: Array<{ toSQL(): Query }>) => {
    const queries = items.map((item) => item.toSQL());
    batchCalls.push(queries);
    const pending: string[] = [];
    for (const query of queries) execute(query, pending); // lança = rollback
    committed.push(...pending);
    return items.map(() => []);
  },
});

vi.mock("@/db", () => ({ getDb: () => db, isDatabaseConfigured: () => true }));
vi.mock("@/lib/research-stage-repository", () => ({
  withResearchStage: vi.fn(async () => undefined),
}));
vi.mock("@/lib/website-intelligence-repository", () => ({
  refreshCompanyWebsiteIntelligence: vi.fn(async () => undefined),
}));

import { persistAnalyzedCompanies } from "@/lib/company-repository";

// Dados fictícios de teste (domínio reservado example), não uma empresa real.
const sourceUrl = "https://loja-teste.example.com.br/sobre";
const searchResults: SearchResult[] = [
  {
    title: "Loja Teste Brasil — sobre a empresa",
    url: sourceUrl,
    content:
      "A Loja Teste é um varejo e e-commerce no Brasil com CNPJ ativo, aplicação web de checkout e API pública para parceiros.",
    publishedAt: "2026-11-01",
    provider: "test",
  } as SearchResult,
];

function candidate(overrides: Partial<AnalyzedCompany> = {}): AnalyzedCompany {
  return {
    name: "Loja Teste Varejo",
    tradeName: "Loja Teste",
    domain: "loja-teste.example.com.br",
    vertical: "Retail",
    subsegment: "Varejo e e-commerce",
    coreBusiness: "Varejo e comércio eletrônico de bens de consumo no Brasil.",
    classificationReason: "Opera loja virtual própria com checkout web.",
    classificationSourceUrl: sourceUrl,
    operatesInBrazil: true,
    brazilOperationEvidence:
      "Empresa brasileira com CNPJ ativo e sede no Brasil.",
    brazilOperationSourceUrl: sourceUrl,
    city: "São Paulo",
    state: "SP",
    country: "Brasil",
    size: "Grande",
    employees: "",
    linkedinUrl: "",
    criteriaMatch: "compatible",
    criteriaReason: "Compatível com o critério de teste.",
    criteriaConfidence: 70,
    description: "Varejista fictícia usada apenas em testes automatizados.",
    solution: "WAAP",
    apiScore: 40,
    waapScore: 60,
    guardicoreScore: 0,
    breakdown: {} as AnalyzedCompany["breakdown"],
    recommendation:
      "Recomendação fictícia para teste automatizado de persistência.",
    evidence: [
      {
        kind: "fact",
        content: "Aplicação web de checkout e API pública para parceiros.",
        quote:
          "A Loja Teste é um varejo e e-commerce no Brasil com CNPJ ativo, aplicação web de checkout",
        sourceUrl,
      },
    ],
    titles: ["CISO"],
    navigatorQuery: "Loja Teste CISO",
    tags: ["varejo"],
    ...overrides,
  };
}

beforeEach(() => {
  directQueries.length = 0;
  batchCalls.length = 0;
  committed.length = 0;
  failOnTable = null;
});

describe("persistAnalyzedCompanies — gravação atômica", () => {
  it("grava empresa, scores, evidências e vínculo num único batch", async () => {
    const runId = "11111111-1111-4111-8111-111111111111";
    const result = await persistAnalyzedCompanies(
      [candidate({ breakdown: breakdownFixture() })],
      searchResults,
      runId,
    );
    expect(result.created).toBe(1);
    expect(batchCalls).toHaveLength(1);

    const tables = batchCalls[0].map((query) => tableOf(query.sql));
    expect(tables[0]).toBe("companies");
    expect(tables).toEqual(
      expect.arrayContaining([
        "companies",
        "company_aliases",
        "solution_scores",
        "opportunity_scores",
        "company_evidence",
        "sdr_intelligence",
        "research_run_companies",
      ]),
    );

    // Todas as linhas filhas apontam para o mesmo id gerado para a empresa.
    const companyId = batchCalls[0][0].params[0];
    expect(companyId).toMatch(/^[0-9a-f-]{36}$/);
    for (const query of batchCalls[0].slice(1)) {
      expect(query.params, tableOf(query.sql)).toContain(companyId);
    }
    // A evidência referencia a fonte upsertada antes do batch.
    const evidence = batchCalls[0].find(
      (query) => tableOf(query.sql) === "company_evidence",
    )!;
    expect(evidence.params).toContain("00000000-0000-4000-8000-000000000001");

    // O SDR cita ids de evidência que existem no insert de evidência do batch.
    const sdr = batchCalls[0].find(
      (query) => tableOf(query.sql) === "sdr_intelligence",
    );
    expect(sdr, "fixture deve gerar SDR").toBeDefined();
    const cited = sdr!.params
      .filter((param): param is string => typeof param === "string")
      .flatMap((param) => param.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? [])
      .filter((id) => id !== companyId && id !== runId);
    expect(cited.length).toBeGreaterThan(0);
    for (const id of cited) expect(evidence.params).toContain(id);
    expect(committed).toContain("companies");

    // Fora do batch só há leituras e o upsert idempotente de fontes.
    const directWrites = directQueries
      .map((query) => tableOf(query.sql))
      .filter(Boolean);
    expect(directWrites).toEqual(["sources"]);
  });

  it("falha numa gravação filha não deixa empresa parcial", async () => {
    failOnTable = "company_evidence";
    await expect(
      persistAnalyzedCompanies(
        [candidate({ breakdown: breakdownFixture() })],
        searchResults,
        "11111111-1111-4111-8111-111111111111",
      ),
    ).rejects.toThrow(/company_ev/);
    // Antes da correção, `companies` e os scores ficavam confirmados aqui.
    expect(committed).not.toContain("companies");
    expect(committed).not.toContain("solution_scores");
    expect(committed).not.toContain("opportunity_scores");
    expect(committed).not.toContain("research_run_companies");
    // Só a fonte (global e idempotente) pode ter sido gravada.
    expect(committed.filter((table) => table !== "sources")).toEqual([]);
  });

  it("candidato rejeitado pelos gates não abre batch", async () => {
    const result = await persistAnalyzedCompanies(
      [candidate({ breakdown: breakdownFixture(), country: "Argentina" })],
      searchResults,
      "11111111-1111-4111-8111-111111111111",
    );
    expect(result.created).toBe(0);
    expect(batchCalls).toHaveLength(0);
  });
});

function breakdownFixture(): AnalyzedCompany["breakdown"] {
  return {
    verticalFit: 15,
    sizeComplexity: 10,
    digitalPresence: 15,
    transactionalChannels: 10,
    recentSignals: 5,
    solutionFit: 5,
    evidenceQuality: 3,
  };
}
