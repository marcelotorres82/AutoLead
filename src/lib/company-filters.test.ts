import { describe, expect, it } from "vitest";
import type { Company } from "@/lib/domain";
import { demoCompanies } from "@/lib/demo-data";
import { verticalNames } from "@/lib/domain";
import {
  companiesForExport,
  companyFiltersToSearchParams,
  defaultCompanyFilters,
  filterCompanies,
  isCompanyEligible,
  parseCompanyFilters,
  type CompanyFilters,
} from "@/lib/company-filters";
import type { AkamaiProduct, ProductFitStatus } from "@/lib/product-fit";

const base = demoCompanies[0];

function company(id: string, overrides: Partial<Company> = {}): Company {
  return {
    ...base,
    id,
    name: `Empresa ${id}`,
    domain: `${id}.com.br`,
    ...overrides,
  };
}

const eligible = {
  qualificationStatus: "READY",
  purchaseFitScore: 50,
  hasFinancialEvidence: true,
} as const;

function filters(overrides: Partial<CompanyFilters> = {}): CompanyFilters {
  return { ...defaultCompanyFilters, ...overrides };
}

function fit(
  status: ProductFitStatus,
): Record<AkamaiProduct, ProductFitStatus> {
  return {
    WAAP: status,
    "API Security": status,
    Guardicore: status,
    "Workforce Protector": status,
  };
}

describe("isCompanyEligible (gates existentes preservados)", () => {
  it("fronteira do ICP: 49 reprova, 50 aprova", () => {
    expect(isCompanyEligible({ ...eligible, purchaseFitScore: 49 })).toBe(
      false,
    );
    expect(isCompanyEligible(eligible)).toBe(true);
  });

  it("ICP ausente, sem evidência financeira ou NEEDS_RESEARCH reprovam", () => {
    expect(isCompanyEligible({ ...eligible, purchaseFitScore: null })).toBe(
      false,
    );
    expect(
      isCompanyEligible({ ...eligible, purchaseFitScore: undefined }),
    ).toBe(false);
    expect(
      isCompanyEligible({ ...eligible, hasFinancialEvidence: undefined }),
    ).toBe(false);
    expect(
      isCompanyEligible({ ...eligible, hasFinancialEvidence: false }),
    ).toBe(false);
    expect(
      isCompanyEligible({ ...eligible, qualificationStatus: "NEEDS_RESEARCH" }),
    ).toBe(false);
  });
});

describe("parseCompanyFilters / companyFiltersToSearchParams", () => {
  it("ida e volta preserva todos os filtros, inclusive qualification", () => {
    const original = filters({
      query: "banco",
      vertical: base.vertical,
      subsegment: base.subsegment,
      solution: base.solution,
      status: base.status,
      state: "SP",
      qualification: "READY",
      productFit: { product: "Guardicore", status: "OPEN" },
      minIcp: 50,
      minOpportunity: 60,
      minConfidence: 70,
    });
    const params = companyFiltersToSearchParams(original);
    expect(params.get("qualification")).toBe("READY");
    expect(params.get("productFit")).toBe("Guardicore:OPEN");
    expect(parseCompanyFilters(params)).toEqual(original);
  });

  it("filtros padrão não geram parâmetros", () => {
    expect(companyFiltersToSearchParams(filters()).toString()).toBe("");
  });

  it("valores inválidos viram 'sem filtro', nunca erro", () => {
    const parsed = parseCompanyFilters(
      new URLSearchParams(
        "qualification=ALL&productFit=Foo:CONFIRMED&minIcp=abc&minOpportunity=-5&minConfidence=Infinity&vertical=",
      ),
    );
    expect(parsed).toEqual(filters());
  });
});

describe("filterCompanies", () => {
  it("busca q olha nome, domínio e vertical (igual à tela)", () => {
    const list = [
      company("a", { vertical: verticalNames[0] }),
      company("b", {
        name: "Outra",
        domain: "zzz.com.br",
        vertical: verticalNames[1],
      }),
    ];
    expect(
      filterCompanies(
        list,
        filters({ query: verticalNames[0].toUpperCase() }),
      ).map((c) => c.id),
    ).toEqual(["a"]);
    expect(
      filterCompanies(list, filters({ query: "zzz" })).map((c) => c.id),
    ).toEqual(["b"]);
  });

  it("qualification READY/REVIEW separa pelo gate ICP >= 50 + evidência financeira", () => {
    const list = [
      company("icp50", eligible),
      company("icp49", { ...eligible, purchaseFitScore: 49 }),
      company("semIcp", { ...eligible, purchaseFitScore: null }),
      company("semFinanceira", { ...eligible, hasFinancialEvidence: false }),
      company("pesquisar", {
        ...eligible,
        purchaseFitScore: 80,
        qualificationStatus: "NEEDS_RESEARCH",
      }),
    ];
    expect(
      filterCompanies(list, filters({ qualification: "READY" })).map(
        (c) => c.id,
      ),
    ).toEqual(["icp50"]);
    expect(
      filterCompanies(list, filters({ qualification: "REVIEW" })).map(
        (c) => c.id,
      ),
    ).toEqual(["icp49", "semIcp", "semFinanceira", "pesquisar"]);
  });

  it("minIcp: ICP ausente nunca passa como zero", () => {
    const list = [
      company("a", { purchaseFitScore: null }),
      company("u", { purchaseFitScore: undefined }),
      company("b", { purchaseFitScore: 0 }),
      company("c", { purchaseFitScore: 50 }),
    ];
    expect(
      filterCompanies(list, filters({ minIcp: 50 })).map((c) => c.id),
    ).toEqual(["c"]);
  });

  it("subsegment, state, minOpportunity e minConfidence são aplicados", () => {
    const list = [
      company("a", {
        subsegment: "X",
        state: "SP",
        opportunityScore: 80,
        confidenceScore: 80,
      }),
      company("b", {
        subsegment: "Y",
        state: "SP",
        opportunityScore: 80,
        confidenceScore: 80,
      }),
      company("c", {
        subsegment: "X",
        state: "RJ",
        opportunityScore: 80,
        confidenceScore: 80,
      }),
      company("d", {
        subsegment: "X",
        state: "SP",
        opportunityScore: 59,
        confidenceScore: 80,
      }),
      company("e", {
        subsegment: "X",
        state: "SP",
        opportunityScore: 80,
        confidenceScore: undefined,
      }),
    ];
    expect(
      filterCompanies(
        list,
        filters({
          subsegment: "X",
          state: "SP",
          minOpportunity: 60,
          minConfidence: 1,
        }),
      ).map((c) => c.id),
    ).toEqual(["a"]);
  });

  it("productFit usa a função de fit injetada e só a chama se preciso", () => {
    const calls: string[] = [];
    const statusById: Record<string, ProductFitStatus> = {
      a: "CONFIRMED",
      b: "PENDING_QUALIFICATION",
      c: "INSUFFICIENT",
    };
    // Só Guardicore varia; os demais produtos ficam INSUFFICIENT. Se o
    // filtro lesse outro produto, o resultado mudaria.
    const fitOf = (c: Company) => {
      calls.push(c.id);
      return { ...fit("INSUFFICIENT"), Guardicore: statusById[c.id] };
    };
    const list = ["a", "b", "c"].map((id) => company(id));
    expect(
      filterCompanies(
        list,
        filters({ productFit: { product: "Guardicore", status: "OPEN" } }),
        fitOf,
      ).map((c) => c.id),
    ).toEqual(["a", "b"]);
    expect(
      filterCompanies(
        list,
        filters({ productFit: { product: "WAAP", status: "OPEN" } }),
        fitOf,
      ),
    ).toEqual([]);
    calls.length = 0;
    filterCompanies(list, filters(), fitOf);
    expect(calls).toEqual([]);
    // Fit só é calculado para quem passou pelos filtros mais baratos.
    filterCompanies(
      list,
      filters({
        query: "Empresa a",
        productFit: { product: "Guardicore", status: "CONFIRMED" },
      }),
      fitOf,
    );
    expect(calls).toEqual(["a"]);
  });
});

describe("companiesForExport", () => {
  const list = [
    company("a", eligible),
    company("b", { ...eligible, purchaseFitScore: 49 }),
  ];

  it("sem ids, aplica os mesmos filtros da tela (inclui qualification)", () => {
    const params = companyFiltersToSearchParams(
      filters({ qualification: "READY" }),
    );
    expect(companiesForExport(list, params).map((c) => c.id)).toEqual(["a"]);
  });

  it("com ids, exporta a seleção e ainda aplica filtros recebidos", () => {
    expect(
      companiesForExport(list, new URLSearchParams("ids=b")).map((c) => c.id),
    ).toEqual(["b"]);
    // Como nas rotas anteriores: ids=b&minIcp=50 não exporta b (ICP 49).
    expect(
      companiesForExport(list, new URLSearchParams("ids=b&minIcp=50")),
    ).toEqual([]);
  });

  it("ordena como a tela: ICP por padrão, ou pelo parâmetro sort", () => {
    const scored = [
      company("x", { name: "B", purchaseFitScore: 60, confidenceScore: 90 }),
      company("y", { name: "A", purchaseFitScore: null, confidenceScore: 10 }),
      company("z", { name: "C", purchaseFitScore: 80, confidenceScore: 50 }),
    ];
    const ids = (q: string) =>
      companiesForExport(scored, new URLSearchParams(q)).map((c) => c.id);
    expect(ids("")).toEqual(["z", "x", "y"]);
    expect(ids("sort=invalido")).toEqual(["z", "x", "y"]);
    expect(ids("sort=name")).toEqual(["y", "x", "z"]);
    expect(ids("sort=confidence")).toEqual(["x", "z", "y"]);
  });

  it("seleção limitada a 100 ids", () => {
    const many = Array.from({ length: 120 }, (_, i) => company(`id${i}`));
    const params = new URLSearchParams({
      ids: many.map((c) => c.id).join(","),
    });
    expect(companiesForExport(many, params)).toHaveLength(100);
  });
});
