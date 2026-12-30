import { describe, expect, it } from "vitest";
import { verifiedQuote } from "@/lib/evidence-quote";

const company = {
  names: ["Acme Logística S.A.", "Acme"],
  domain: "acme.com.br",
};
const own = {
  title: "Sobre",
  url: "https://www.acme.com.br/sobre",
  content:
    "Quem somos.  Nosso data center opera\n80 servidores virtuais. Fale conosco.",
};
const press = {
  title: "Notícia",
  url: "https://jornal.test/acme",
  content:
    "A Acme emprega 1.501 funcionários no Brasil. A Beta emprega 5.000 funcionários no Brasil.",
};
const sources = [own, press];
const check = (quote: unknown, sourceUrl = press.url) =>
  verifiedQuote({ quote, sourceUrl, company, sources });

describe("verifiedQuote", () => {
  it("aceita trecho literal do site da empresa, sem exigir o nome", () => {
    expect(
      check("Nosso data center opera 80 servidores virtuais.", own.url),
    ).toEqual({
      quote: "Nosso data center opera 80 servidores virtuais.",
      sourceUrl: own.url,
    });
  });

  it("aceita trecho de terceiro que cita a empresa", () => {
    expect(
      check("A Acme emprega 1.501 funcionários no Brasil.")?.sourceUrl,
    ).toBe(press.url);
  });

  it("recusa trecho de terceiro sobre outra empresa", () => {
    expect(check("A Beta emprega 5.000 funcionários no Brasil.")).toBeNull();
  });

  it("não confunde o nome com parte de outra palavra", () => {
    const content = "A Acmex emprega 5.000 funcionários no Brasil.";
    expect(
      verifiedQuote({
        quote: content,
        sourceUrl: press.url,
        company,
        sources: [{ ...press, content }],
      }),
    ).toBeNull();
  });

  it("recusa número alterado, paráfrase, trecho curto e valor que não é texto", () => {
    expect(check("A Acme emprega 2.501 funcionários no Brasil.")).toBeNull();
    expect(
      check("A Acme tem mais de mil e quinhentos funcionários."),
    ).toBeNull();
    expect(check("A Acme emprega 1.501")).toBeNull();
    expect(check(null)).toBeNull();
    expect(check(1501)).toBeNull();
  });

  it("corrige a URL para a fonte em que o trecho está", () => {
    expect(
      check("Nosso data center opera 80 servidores virtuais.", press.url)
        ?.sourceUrl,
    ).toBe(own.url);
  });

  it("domínio parecido não conta como site da empresa", () => {
    expect(
      verifiedQuote({
        quote: "Nosso data center opera 80 servidores virtuais.",
        sourceUrl: "https://naoacme.com.br/",
        company,
        sources: [{ ...own, url: "https://naoacme.com.br/" }],
      }),
    ).toBeNull();
  });

  it.each([
    "Acme Logística S.A.",
    "Acme Logística S/A",
    "Acme Logística Ltda.",
  ])("ignora o sufixo societário de %s", (name) => {
    const content = "A Acme Logística opera 80 servidores virtuais.";
    expect(
      verifiedQuote({
        quote: content,
        sourceUrl: press.url,
        company: { names: [name], domain: "acme.com.br" },
        sources: [{ ...press, content }],
      }),
    ).not.toBeNull();
  });

  it("nome que também é palavra comum exige maiúscula", () => {
    const vale = { names: ["Vale"], domain: "vale.com" };
    const accepts = (content: string) =>
      verifiedQuote({
        quote: content,
        sourceUrl: press.url,
        company: vale,
        sources: [{ ...press, content }],
      }) !== null;
    expect(accepts("Não vale a pena: a Beta opera 900 servidores.")).toBe(
      false,
    );
    expect(accepts("Segundo a Vale, são 900 servidores virtuais.")).toBe(true);
  });

  it("gov.br não é o site próprio de um órgão", () => {
    const content = "O órgão opera 900 servidores virtuais em produção.";
    expect(
      verifiedQuote({
        quote: content,
        sourceUrl: "https://www.fazenda.sp.gov.br/a",
        company: { names: ["Ministério X"], domain: "www.gov.br" },
        sources: [
          { title: "a", url: "https://www.fazenda.sp.gov.br/a", content },
        ],
      }),
    ).toBeNull();
  });
});
