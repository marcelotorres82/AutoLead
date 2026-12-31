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

const companyRow = Object.keys(getTableColumns(schema.companies)).map(
  (key) =>
    (
      ({
        id: companyId,
        name: "Loja Teste",
        domain: "loja-teste.example",
        analysisMetadata: {},
      }) as Record<string, unknown>
    )[key] ?? null,
);
const proxy = drizzle(
  async (sql, params) => {
    direct.push({ sql, params });
    if (/from "companies"/.test(sql)) return { rows: [companyRow] };
    if (/from "company_evidence"/.test(sql)) return { rows: stored };
    if (/from "sources"/.test(sql)) return { rows: [[sourceId, url]] };
    return { rows: [] };
  },
  { schema },
);
const db = Object.assign(proxy, {
  batch: async (items: Array<{ toSQL(): Query }>) => {
    batches.push(items.map((item) => item.toSQL()));
    return items.map(() => []);
  },
});
const analyzeBatch = vi.fn();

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
    batches.length = 0;
    stored = [];
  });

  it("grava nota e citação nova na mesma transação", async () => {
    answer([fact()]);
    const result = await refreshCompanyQualification(companyId, "run");
    expect(result.newEvidence).toBe(1);
    expect(batches).toHaveLength(1);
    expect(tables(batches[0])).toEqual([
      "companies",
      "opportunity_scores",
      "company_evidence",
    ]);
    const params = batches[0][2].params;
    expect(params).toEqual(
      expect.arrayContaining([companyId, sourceId, quote, true]),
    );
    expect(batches[0][2].sql).toContain("on conflict do nothing");
  });

  it("não regrava citação que já está na ficha", async () => {
    stored = [[sourceId, quote]];
    answer([fact()]);
    const result = await refreshCompanyQualification(companyId, "run");
    expect(result.newEvidence).toBe(0);
    expect(tables(batches[0])).toEqual(["companies", "opportunity_scores"]);
  });

  it("não grava resumo da IA sem citação", async () => {
    answer([fact({ quote: null })]);
    const result = await refreshCompanyQualification(companyId, "run");
    expect(result.newEvidence).toBe(0);
    expect(tables(batches[0])).toEqual(["companies", "opportunity_scores"]);
  });

  it.each([
    ["nenhuma empresa", () => analyzeBatch.mockResolvedValue([])],
    ["outra empresa", () => answer([fact()], "outra.example")],
    ["empresa sem evidência", () => answer([])],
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
