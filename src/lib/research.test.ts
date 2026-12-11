import { describe, expect, it } from "vitest";
import {
  buildSearchQueries,
  extractDeterministicCandidates,
  cronAuthorized,
  isAutonomousDiscoveryKind,
  isBelowIcpCompanySize,
  mergeSearchResults,
  runDailyResearch,
} from "@/lib/research";
describe("cron", () => {
  it("autentica bearer", () => {
    expect(cronAuthorized("Bearer segredo", "segredo")).toBe(true);
    expect(cronAuthorized("segredo", "segredo")).toBe(false);
  });
  it("executa modo demo", async () =>
    expect((await runDailyResearch("2099-01-01", true)).status).toBe(
      "completed",
    ));
  it("cria buscas públicas orientadas pelo critério e pelo LinkedIn", () => {
    const queries = buildSearchQueries(
      "empresas de e-commerce com até 1.000 funcionários",
    );
    expect(queries).toHaveLength(5);
    expect(queries).toContain(
      "empresas de e-commerce com até 1.000 funcionários Brasil site:linkedin.com/company",
    );
    expect(queries[0]).toContain("operação no Brasil");
  });
  it("inclui as subverticais na pesquisa padrão", () => {
    expect(buildSearchQueries(undefined, ["Video Media"])[0]).toContain(
      "Workflow de vídeo e OVP OR Transmissão/broadcast OR OTT",
    );
  });
  it("não pesquisa consultorias de TI, tecnologia ou telecom", () => {
    const queries = buildSearchQueries(undefined, ["Business Services"]);
    expect(queries.join(" ")).not.toContain("Consultoria e serviços de TI");
    expect(queries[0]).toContain("-telecom");
    expect(queries[0]).toContain('-"consultoria de TI"');
  });
  it("intercala consultas e remove URLs canônicas repetidas", () => {
    const result = (title: string, url: string) => ({
      title,
      url,
      content: title,
    });
    expect(
      mergeSearchResults(
        [
          [
            result("A1", "https://a.example/empresa?utm_source=teste"),
            result("A2", "https://a.example/outra"),
          ],
          [
            result("B1", "https://b.example/empresa"),
            result("A1 repetida", "https://a.example/empresa#sobre"),
          ],
        ],
        10,
      ).map((item) => item.title),
    ).toEqual(["A1", "B1", "A2"]);
  });
});

describe("identidade comercial Free-Only", () => {
  const cnpj = "12345678000195";
  const record = {
    cnpj, razaoSocial: "Varejo Exemplo Ltda", nomeFantasia: "Varejo Exemplo",
    cnaeFiscalDescricao: "Comércio varejista de mercadorias", porte: "Não informado",
    municipio: "Curitiba", uf: "PR", situacaoCadastral: "ATIVA", capitalSocial: 0, qsa: [],
  };
  const registry = new Map([[cnpj, record]]);
  const official = { title: "Varejo Exemplo | Site institucional", url: "https://varejoexemplo.com.br/", content: "Varejo Exemplo CNPJ 12.345.678/0001-95" };
  it("rejeita artigos, páginas de login, vagas e diretórios sem inventar empresas", () => {
    const bad = [
      { title: "8 comportamentos típicos de pessoas inconvenientes", url: "https://siteladom.com.br/", content: "Artigo publicado no Brasil" },
      { title: "Login", url: "https://resultados.amaissaude.com.br/", content: official.content },
      { title: official.title, url: "https://varejoexemplo.com.br/blog/estudo", content: official.content },
      { title: official.title, url: "https://econodata.com.br/", content: official.content },
    ];
    expect(extractDeterministicCandidates(bad, undefined, [], registry)).toEqual([]);
  });
  it("exige identidade ativa e vinculada ao resultado institucional", () => {
    expect(extractDeterministicCandidates([official], undefined, [])).toEqual([]);
    expect(extractDeterministicCandidates([official], undefined, [], new Map([[cnpj, {...record, situacaoCadastral: "INATIVA"}]]))).toEqual([]);
    expect(extractDeterministicCandidates([{...official, title: "Outro nome"}], undefined, [], registry)).toEqual([]);
    const candidates = extractDeterministicCandidates([official], undefined, [], registry);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({name: "Varejo Exemplo", city: "Curitiba", state: "PR", employees: "Não informado", apiScore: 0, waapScore: 0, guardicoreScore: 0, criteriaMatch: "uncertain"});
  });
  it("descarta microempresas e empresas de pequeno porte (fora do ICP)", () => {
    for (const porte of ["ME", "EPP", "MICRO EMPRESA", "EMPRESA DE PEQUENO PORTE"]) {
      expect(isBelowIcpCompanySize(porte)).toBe(true);
      expect(extractDeterministicCandidates([official], undefined, [], new Map([[cnpj, {...record, porte}]]))).toEqual([]);
    }
    expect(isBelowIcpCompanySize("DEMAIS")).toBe(false);
    expect(isBelowIcpCompanySize("Não informado")).toBe(false);
  });
});

describe("ARGUS autônomo", () => {
  it("alimenta a fila diária a partir das execuções agendadas", () => {
    expect(isAutonomousDiscoveryKind("daily")).toBe(true);
    expect(isAutonomousDiscoveryKind("argus-1733900000000")).toBe(true);
    expect(isAutonomousDiscoveryKind("manual")).toBe(false);
  });
});
