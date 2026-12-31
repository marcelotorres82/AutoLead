import { drizzle } from "drizzle-orm/pg-proxy";
import { getTableColumns } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

/**
 * Regressão (#4): "Atualizar empresa" recalculava a nota sem gravar as provas,
 * e zerava nota e ICP quando a IA deixava de citar a empresa.
 */
type Query = { sql: string; params: unknown[] };
const companyId = "11111111-1111-4111-8111-111111111111";
const sourceId = "22222222-2222-4222-8222-222222222222";
const url = "https://loja-teste.example/sobre";
const quote = "Nossa operação conta com 80 servidores virtuais em produção.";
const direct: Query[] = [];
const batches: Query[][] = [];
let stored: unknown[][] = [];

const columns = (
  table: Parameters<typeof getTableColumns>[0],
  values: Record<string, unknown>,
) => Object.keys(getTableColumns(table)).map((key) => values[key] ?? null);
/** Evidência já gravada, no formato do join com a fonte. */
const storedRow = (content: string, sourceUrl: string) => [
  ...columns(schema.companyEvidence, {
    id: sourceId,
    companyId,
    sourceId,
    kind: "fact",
    content,
    evidenceType: "financial",
    statementKind: "FACT",
    excerpt: content,
    confidence: 90,
    sourceQuality: 100,
    freshnessScore: 100,
    verified: true,
    relevantSolutions: [],
    collectedAt: "2026-12-01T00:00:00Z",
  }),
  ...columns(schema.sources, {
    id: sourceId,
    title: "Sobre",
    domain: "loja-teste.example",
    url: sourceUrl,
    accessedAt: "2026-12-01T00:00:00Z",
    publishedAt: "2026-12-01T00:00:00Z",
    summary: "",
  }),
];

let analysisMetadata: unknown = {};
const companyRow = () =>
  columns(schema.companies, {
    id: companyId,
    name: "Loja Teste",
    domain: "loja-teste.example",
    analysisMetadata,
  });
const proxy = drizzle(
  async (sql, params) => {
    direct.push({ sql, params });
    if (/from "companies"/.test(sql))
      return {
        rows: [
          /^select "analysis_metadata" from/.test(sql)
            ? [analysisMetadata]
            : companyRow(),
        ],
      };
    if (/from "company_evidence"/.test(sql)) return { rows: stored };
    if (/from "sources"/.test(sql)) return { rows: [[sourceId, url]] };
    return { rows: [] };
  },
  { schema },
);
const db = Object.assign(proxy, {
  batch: async (items: Array<{ toSQL(): Query }>) => {
    const hook = beforeCommit;
    beforeCommit = undefined;
    hook?.();
    batches.push(items.map((item) => item.toSQL()));
    return items.map(() => []);
  },
});
const analyzeBatch = vi.fn();
let beforeCommit: (() => void) | undefined;

vi.mock("@/db", () => ({ getDb: () => db }));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/search-quota", () => ({ recordRunSearches: vi.fn() }));
vi.mock("@/lib/providers/exa", () => ({ ExaSearchProvider: class {} }));
vi.mock("@/lib/providers/multi-search", () => ({
  MultiSearchProvider: class {
    async search() {
      return [{ title: "Sobre", url, content: quote }];
    }
  },
}));
vi.mock("@/lib/providers/ai-chain", () => ({
  hasAiProvider: () => true,
  fallbackAiProvider: () => ({ analyzeBatch }),
}));

const { refreshCompanyQualification } =
  await import("@/lib/qualification-refresh");
const tables = (queries: Query[]) =>
  queries.map(({ sql }) => sql.match(/^(?:insert into|update) "(\w+)"/)?.[1]);
const answer = (evidence: unknown[], domain = "loja-teste.example") =>
  analyzeBatch.mockResolvedValue([{ domain, evidence }]);
const fact = (over = {}) => ({
  kind: "fact",
  content: "Resumo da IA.",
  quote,
  sourceUrl: url,
  ...over,
});

describe("refreshCompanyQualification", () => {
  beforeEach(() => {
    direct.length = 0;
    analyzeBatch.mockReset();
    beforeCommit = undefined;
    batches.length = 0;
    stored = [];
    analysisMetadata = {};
  });

  it("grava nota e citação nova na mesma transação", async () => {
    answer([fact()]);
    const result = await refreshCompanyQualification(companyId, "run");
    expect(result.newEvidence).toBe(1);
    expect(batches).toHaveLength(1);
    expect(tables(batches[0])).toEqual([
      "companies",
      undefined, // guarda contra atualização concorrente
      "opportunity_scores",
      "company_evidence",
    ]);
    const params = batches[0][3].params;
    expect(params).toEqual(
      expect.arrayContaining([companyId, sourceId, quote, true]),
    );
    expect(batches[0][3].sql).toContain("on conflict do nothing");
  });

  it("não regrava citação que já está na ficha", async () => {
    stored = [storedRow(quote, url)];
    answer([fact()]);
    const result = await refreshCompanyQualification(companyId, "run");
    expect(result.newEvidence).toBe(0);
    expect(tables(batches[0])).not.toContain("company_evidence");
  });

  it("recalcula com a ficha atual quando outra atualização grava no meio", async () => {
    answer([fact()]);
    beforeCommit = () => {
      stored = [
        storedRow(
          "A Loja Teste registrou receita líquida de R$ 2,5 bilhões em 2026.",
          "https://loja-teste.example/ri",
        ),
      ];
      throw new Error("Failed query", {
        cause: new Error("division by zero"),
      });
    };
    const result = await refreshCompanyQualification(companyId, "run");
    expect(result.purchaseFit.hasFinancialEvidence).toBe(true);
    expect(batches).toHaveLength(1);
    expect(analyzeBatch).toHaveBeenCalledOnce();
  });

  it("não repete a gravação em outro erro do banco", async () => {
    answer([fact()]);
    beforeCommit = () => {
      throw new Error("connection reset");
    };
    await expect(refreshCompanyQualification(companyId, "run")).rejects.toThrow(
      "connection reset",
    );
    expect(batches).toHaveLength(0);
  });

  it("mantém a evidência financeira já gravada no cálculo do ICP", async () => {
    stored = [
      storedRow(
        "A Loja Teste registrou receita líquida de R$ 2,5 bilhões em 2026.",
        "https://loja-teste.example/ri",
      ),
    ];
    answer([fact()]);
    const result = await refreshCompanyQualification(companyId, "run");
    expect(result.newEvidence).toBe(1);
    expect(result.purchaseFit.hasFinancialEvidence).toBe(true);
  });

  it("mantém critério auditado e ainda recente que a IA não citou de novo", async () => {
    const published = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const audited = (publishedAt: string) => ({
      score: 20,
      max: 20,
      evidence: [{ publishedAt }],
    });
    const none = { score: 0, max: 25, evidence: [] };
    const report = (publishedAt: string) => ({
      qualification: {
        version: "precision-v2",
        policy: { minEmployeesExclusive: 0, targetYear: 2027, recentDays: 365 },
        breakdown: {
          headcount: audited(publishedAt),
          technology: none,
          growth: none,
          roadmap: none,
        },
      },
    });
    answer([fact()]);
    analysisMetadata = report(published);
    const current = await refreshCompanyQualification(companyId, "run");
    expect(current.qualification).toMatchObject({
      score: 20,
      qualified: false,
    });
    analysisMetadata = report("2020-01-01T00:00:00.000Z");
    const expired = await refreshCompanyQualification(companyId, "run");
    expect(expired.qualification.score).toBe(0);
  });

  it.each([
    ["nenhuma empresa", () => analyzeBatch.mockResolvedValue([])],
    ["outra empresa", () => answer([fact()], "outra.example")],
    ["empresa sem evidência", () => answer([])],
    ["só resumo sem citação", () => answer([fact({ quote: null })])],
    [
      "citação inventada",
      () =>
        answer([
          fact({ quote: "A Loja Teste tem 9.999 servidores virtuais." }),
        ]),
    ],
    [
      "só fonte não coletada",
      () => answer([fact({ sourceUrl: "https://x.example/" })]),
    ],
  ])("preserva a nota anterior quando a IA devolve %s", async (_, setup) => {
    setup();
    await expect(refreshCompanyQualification(companyId, "run")).rejects.toThrow(
      "qualificação anterior preservada",
    );
    expect(batches).toHaveLength(0);
    expect(tables(direct).filter(Boolean)).toEqual([]);
  });
});
