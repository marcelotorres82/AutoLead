import { describe, expect, it } from "vitest";
import {
  buildSearchQueries,
  cronAuthorized,
  extractDeterministicCandidates,
  inferVerticalAndSubsegment,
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
