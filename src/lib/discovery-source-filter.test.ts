import { describe, expect, it } from "vitest";
import {
  domainBrandLabel,
  registrableDomain,
  rejectNonCompanySource,
  resolveCompanyName,
} from "@/lib/discovery-source-filter";

describe("fontes que não são empresas", () => {
  it("rejeita fórum, pergunta, agendamento e curso estrangeiro (casos reais)", () => {
    expect(
      rejectNonCompanySource({
        url: "https://www.reddit.com/r/relacionamentos/comments/abc/pq_alguns_homens/",
        title: "Pq alguns homens comprometidos seguem mulheres aleatórias no ...",
      }),
    ).toBe("non_company_domain");
    expect(
      rejectNonCompanySource({
        url: "https://es.stackoverflow.com/questions/123/calculadora-con-poo-python",
        title: "Calculadora con poo python",
      }),
    ).toBe("non_company_domain");
    expect(
      rejectNonCompanySource({
        url: "https://agendamento.amaissaude.com.br/sao-paulo",
        title: "Agendamento Digital a+ em São Paulo",
      }),
    ).toBe("service_subdomain");
    expect(
      rejectNonCompanySource({
        url: "https://dsw.aau.edu.et/anatomia-sistema-reprodutor-cadela",
        title: "Anatomia Sistema Reprodutor Cadela",
      }),
    ).toBe("foreign_domain");
  });

  it("rejeita caminho de fórum e título em forma de pergunta", () => {
    expect(
      rejectNonCompanySource({
        url: "https://comunidadexyz.com.br/forum/topico-1",
        title: "Dúvida sobre frete",
      }),
    ).toBe("forum_or_question_path");
    expect(
      rejectNonCompanySource({
        url: "https://empresa.com.br/blog/post",
        title: "Como escolher uma transportadora?",
      }),
    ).toBe("question_title");
  });

  it("aceita site institucional brasileiro e domínio genérico", () => {
    expect(
      rejectNonCompanySource({
        url: "https://www.jamef.com.br/sobre",
        title: "Jamef | Transportadora de cargas",
      }),
    ).toBeNull();
    expect(
      rejectNonCompanySource({
        url: "https://www.loggi.com/",
        title: "Loggi - Logística e entregas",
      }),
    ).toBeNull();
  });
});

describe("domínio registrável", () => {
  it("separa subdomínio e marca", () => {
    expect(registrableDomain("agendamento.amaissaude.com.br")).toBe(
      "amaissaude.com.br",
    );
    expect(registrableDomain("www.loggi.com")).toBe("loggi.com");
    expect(domainBrandLabel("agendamento.amaissaude.com.br")).toBe("amaissaude");
  });
});

describe("nome da empresa", () => {
  it("usa o segmento do título confirmado pelo domínio", () => {
    expect(resolveCompanyName("Jamef | Transportadora de cargas", "jamef.com.br")).toBe(
      "Jamef",
    );
    expect(resolveCompanyName("Logística e entregas - Loggi", "loggi.com")).toBe(
      "Loggi",
    );
  });

  it("aceita sufixo societário mesmo sem casar com o domínio", () => {
    expect(
      resolveCompanyName("Transportes Exemplo S.A. | Institucional", "tex.com.br"),
    ).toBe("Transportes Exemplo S.A.");
  });

  it("nunca usa o título da página como nome", () => {
    expect(
      resolveCompanyName(
        "Agendamento Digital a+ em São Paulo",
        "agendamento.amaissaude.com.br",
      ),
    ).toBeNull();
    expect(
      resolveCompanyName("Calculadora con poo python", "es.stackoverflow.com"),
    ).toBeNull();
    expect(
      resolveCompanyName("Anatomia Sistema Reprodutor Cadela", "dsw.aau.edu.et"),
    ).toBeNull();
    expect(
      resolveCompanyName(
        "Pq alguns homens comprometidos seguem mulheres aleatórias no ...",
        "reddit.com",
      ),
    ).toBeNull();
  });
});
