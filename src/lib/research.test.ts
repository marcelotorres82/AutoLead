import { describe, expect, it } from "vitest";
import { verticalNames } from "@/lib/domain";
import {
  buildSearchQueries,
  countRepeatedCompanies,
  criteriaQueriesPerRun,
  cronAuthorized,
  extractDeterministicCandidates,
  findKnownCompaniesInSources,
  inferVerticalAndSubsegment,
  mergeSearchResults,
  rotateB2BQueries,
  runDailyResearch,
  shouldBypassSearchCache,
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

describe("extração por regras sem alucinação", () => {
  const result = (title: string, url: string, content: string) => ({
    title,
    url,
    content,
    provider: "public-web",
  });

  // Casos reais vistos em produção (prints de 11/12/2026).
  const falsePositives = [
    result(
      "Pq alguns homens comprometidos seguem mulheres aleatórias no ...",
      "https://www.reddit.com/r/relacionamentos/comments/abc/pq_alguns_homens/",
      "Você pediu as mulheres, mas eu sou homem, não sei se tu quer saber meu pensamento porém de mesmo modo vou deixa-lo aqui para vocês.",
    ),
    result(
      "Agendamento Digital a+ em São Paulo",
      "https://agendamento.amaissaude.com.br/sao-paulo",
      "Como acessar os resultados dos exames? Você pode acessar os resultados no site do laboratório ou no app a+, em São Paulo.",
    ),
    result(
      "Anatomia Sistema Reprodutor Cadela",
      "https://dsw.aau.edu.et/anatomia-sistema-reprodutor-cadela",
      "Examine os conteúdos detalhados elaborados por especialistas. Assista ao vídeo e analise a imagem para obter informações adicionais.",
    ),
    result(
      "Calculadora con poo python",
      "https://es.stackoverflow.com/questions/123/calculadora-con-poo-python",
      "Estoy intentando realizar una calculadora orientada a objetos con python, pero hasta este punto no se que hacer para que termine de funcionarme.",
    ),
  ];

  it("não transforma fórum, pergunta, agendamento ou curso em empresa", () => {
    expect(extractDeterministicCandidates(falsePositives, undefined, [])).toEqual(
      [],
    );
  });

  it("não atribui setor sem atividade descrita na fonte", () => {
    expect(
      inferVerticalAndSubsegment(
        "Assista ao vídeo e analise a imagem para obter informações adicionais.",
      ),
    ).toBeNull();
    expect(
      inferVerticalAndSubsegment("Você pode acessar os resultados no app."),
    ).toBeNull();
    expect(
      inferVerticalAndSubsegment("Transportadora com operação logística nacional"),
    ).toEqual({ vertical: "Business Services", subsegment: "Logística" });
  });

  it("mantém empresa real com nome confirmado pelo domínio, sem inventar porte", () => {
    const [company, ...rest] = extractDeterministicCandidates(
      [
        result(
          "Jamef | Transportadora de cargas",
          "https://www.jamef.com.br/sobre",
          "A Jamef é uma transportadora brasileira com filiais em Belo Horizonte e todo o Brasil, especializada em logística de cargas fracionadas.",
        ),
      ],
      undefined,
      [],
    );
    expect(rest).toHaveLength(0);
    expect(company.name).toBe("Jamef");
    expect(company.domain).toBe("jamef.com.br");
    expect(company.subsegment).toBe("Logística");
    expect(company.city).toBe("Belo Horizonte");
    expect(company.employees).toBe("");
    expect(company.size).toBe("Não comprovado");
    expect(company.waapScore).toBe(0);
  });
});

describe("buscas que mudam a cada rodada", () => {
  it("rodadas seguidas sem critério não repetem as mesmas buscas", () => {
    const first = buildSearchQueries(undefined, verticalNames, {
      rotation: 0,
      limit: 8,
    });
    const second = buildSearchQueries(undefined, verticalNames, {
      rotation: 1,
      limit: 8,
    });
    expect(first).toHaveLength(8);
    expect(second).toHaveLength(8);
    expect(second.filter((query) => first.includes(query))).toEqual([]);
  });

  it("todas as verticais ativas entram no ciclo, não só as duas primeiras", () => {
    const covered = new Set<string>();
    for (let rotation = 0; rotation < 2; rotation += 1) {
      for (const query of buildSearchQueries(undefined, verticalNames, {
        rotation,
        limit: 8,
      })) {
        for (const vertical of verticalNames)
          if (query.includes(`Brasil ${vertical} (`)) covered.add(vertical);
      }
    }
    expect([...covered].sort()).toEqual([...verticalNames].sort());
  });

  it("usa só as verticais ativas recebidas e nenhuma outra", () => {
    const queries = buildSearchQueries(undefined, ["Retail", "Education"], {
      rotation: 3,
      limit: 8,
    });
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries)
      expect(/Brasil (Retail|Education) \(/.test(query)).toBe(true);
    expect(buildSearchQueries(undefined, [], { rotation: 1 })).toEqual([]);
  });

  it("com o tempo busca cada subvertical e várias regiões", () => {
    const all = Array.from({ length: 40 }, (_, rotation) =>
      buildSearchQueries(undefined, ["Video Media"], { rotation, limit: 2 }),
    ).flat();
    expect(all.some((query) => query.includes("Video Media (OTT)"))).toBe(true);
    expect(
      all.some((query) => query.includes("Video Media (Transmissão/broadcast)")),
    ).toBe(true);
    expect(all.some((query) => query.includes(" em Bahia "))).toBe(true);
    expect(all.every((query) => query.includes("-telecom"))).toBe(true);
  });

  it("varia as buscas da pesquisa com critério sem perder o critério", () => {
    const criteria = "empresas de e-commerce com até 1.000 funcionários";
    const runs = Array.from({ length: 6 }, (_, rotation) =>
      buildSearchQueries(criteria, verticalNames, { rotation }),
    );
    expect(runs[0]).toHaveLength(criteriaQueriesPerRun);
    for (let index = 1; index < runs.length; index += 1)
      expect(runs[index].filter((query) => runs[0].includes(query))).toEqual(
        [],
      );
    for (const query of runs.flat()) expect(query.startsWith(criteria)).toBe(true);
  });
});

describe("memória de 24 h das buscas", () => {
  it("busca de novo quando a última rodada igual não trouxe empresa nova", () => {
    expect(
      shouldBypassSearchCache({ forceRefresh: false, previousFoundCount: 0 }),
    ).toBe(true);
  });
  it("reaproveita a memória quando a rodada anterior rendeu empresas", () => {
    expect(
      shouldBypassSearchCache({ forceRefresh: false, previousFoundCount: 3 }),
    ).toBe(false);
    expect(
      shouldBypassSearchCache({ forceRefresh: false, previousFoundCount: null }),
    ).toBe(false);
  });
  it("respeita o pedido explícito de nova busca", () => {
    expect(
      shouldBypassSearchCache({ forceRefresh: true, previousFoundCount: 5 }),
    ).toBe(true);
  });
});

describe("empresas já conhecidas contam como repetidas", () => {
  const inventory = [
    { name: "Jamef Transportes", domain: "jamef.com.br", aliases: ["Jamef"] },
    { name: "Escola Exemplo", domain: "", aliases: [] },
    { name: "Loja Modelo", domain: "lojamodelo.com.br", aliases: [] },
  ];
  const source = (title: string, url: string) => ({
    title,
    url,
    content: title,
  });

  it("acha conhecidas pelo site, pelo LinkedIn e por diretório", () => {
    const found = findKnownCompaniesInSources(
      [
        source("Jamef | Sobre", "https://www.jamef.com.br/sobre"),
        source("Jamef | Contato", "https://jamef.com.br/contato"),
        source(
          "Escola Exemplo | LinkedIn",
          "https://br.linkedin.com/company/escola-exemplo",
        ),
        source(
          "Loja Modelo - CNPJ 12.345.678/0001-90 | Econodata",
          "https://www.econodata.com.br/consulta-empresa/12345678000190",
        ),
        source("Nova Empresa", "https://novaempresa.com.br"),
      ],
      inventory,
    );
    expect([...found].sort()).toEqual([
      "jamef.com.br",
      "lojamodelo.com.br",
      "nome:escola exemplo",
    ]);
  });

  it("não conta portal de notícias ou de vagas como empresa conhecida", () => {
    expect(
      findKnownCompaniesInSources(
        [
          source("Jamef expande", "https://g1.globo.com/economia/jamef"),
          source("Vaga de SRE", "https://portal.gupy.io/job/12345"),
        ],
        [
          ...inventory,
          { name: "Globo", domain: "globo.com", aliases: [] },
          { name: "Gupy", domain: "gupy.io", aliases: [] },
        ],
      ).size,
    ).toBe(0);
  });

  it("soma conhecidas das fontes e da análise sem contar duas vezes", () => {
    expect(
      countRepeatedCompanies({
        results: [source("Jamef", "https://www.jamef.com.br")],
        candidates: [
          { name: "Jamef", domain: "jamef.com.br" },
          { name: "Loja Modelo", domain: "lojamodelo.com.br" },
          { name: "Nova Empresa", domain: "novaempresa.com.br" },
        ],
        inventory,
      }),
    ).toBe(2);
  });

  it("conta uma vez a empresa sugerida em dobro na mesma rodada", () => {
    expect(
      countRepeatedCompanies({
        results: [],
        candidates: [
          { name: "Jamef", domain: "jamef.com.br" },
          { name: "Jamef Transportes", domain: "www.jamef.com.br" },
          { name: "Nova Empresa", domain: "novaempresa.com.br" },
          { name: "Nova Empresa", domain: "novaempresa.com.br" },
        ],
        inventory,
      }),
    ).toBe(2);
  });
});

describe("buscas em LinkedIn e diretórios", () => {
  const queries = ["varejo Brasil site:br.linkedin.com/company funcionários"];
  it("mudam de região a cada rodada no critério em texto livre", () => {
    expect(rotateB2BQueries(queries, "varejo", 0)).toEqual(queries);
    expect(rotateB2BQueries(queries, "varejo", 1)).toEqual([
      `${queries[0]} São Paulo`,
    ]);
  });
  it("ficam iguais quando o critério é um LinkedIn ou CNPJ", () => {
    expect(
      rotateB2BQueries(queries, "https://www.linkedin.com/company/acme", 3),
    ).toEqual(queries);
    expect(rotateB2BQueries(queries, "CNPJ 12.345.678/0001-90", 3)).toEqual(
      queries,
    );
  });
});
