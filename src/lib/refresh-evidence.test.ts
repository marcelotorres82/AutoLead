import { describe, expect, it } from "vitest";
import {
  evidenceIdFor,
  quotedEvidenceForCompany,
  repeatsQuote,
} from "@/lib/refresh-evidence";

// Dados fictícios de teste, não empresas reais.
const own = {
  title: "Sobre",
  url: "https://www.loja-teste.example/sobre",
  content: "Nossa operação conta com 80 servidores\n  virtuais em produção.",
};
const news = {
  title: "Notícia",
  url: "https://noticias.example/a",
  content:
    "A Loja Teste emprega 1.800 funcionários no Brasil. Uma rival tem 900 servidores virtuais em produção. Isso não vale para todas as empresas do setor.",
};
const company = {
  names: ["Loja Teste S.A.", null],
  domain: "loja-teste.example",
};
const item = (
  quote: string | null,
  sourceUrl: string,
  kind: "fact" | "signal" | "hypothesis" = "fact",
) => ({ kind, content: "Resumo escrito pela IA.", quote, sourceUrl });
const quotes = (
  evidence: ReturnType<typeof item>[],
  target: Parameters<typeof quotedEvidenceForCompany>[2] = company,
) =>
  quotedEvidenceForCompany(evidence, [own, news], target).map((e) => e.quote);

describe("quotedEvidenceForCompany", () => {
  it("aceita citação do site da empresa, normalizando espaços", () => {
    const quote =
      "Nossa operação conta com 80 servidores virtuais em produção.";
    expect(quotes([item(quote, own.url)])).toEqual([quote]);
  });

  it("aceita citação de terceiro que contém o nome da empresa", () => {
    const quote = "A Loja Teste emprega 1.800 funcionários no Brasil.";
    expect(quotes([item(quote, news.url)])).toEqual([quote]);
  });

  it("recusa citação de terceiro que não cita a empresa", () => {
    expect(
      quotes([
        item("Uma rival tem 900 servidores virtuais em produção.", news.url),
      ]),
    ).toEqual([]);
  });

  it("não confunde o nome com uma palavra comum", () => {
    expect(
      quotes(
        [item("Isso não vale para todas as empresas do setor.", news.url)],
        { names: ["Vale"], domain: "vale-teste.example" },
      ),
    ).toEqual([]);
  });

  it("recusa citação inventada, fonte não coletada, hipótese e só resumo", () => {
    const real = "A Loja Teste emprega 1.800 funcionários no Brasil.";
    expect(
      quotes([
        item("A Loja Teste emprega 9.999 funcionários no Brasil.", news.url),
        item(real, "https://outra.example/"),
        item(real, own.url),
        item(real, news.url, "hypothesis"),
        item(null, news.url),
      ]),
    ).toEqual([]);
  });

  it("não aceita domínio que só termina igual", () => {
    const source = { ...own, url: "https://outraloja-teste.example/" };
    expect(
      quotedEvidenceForCompany(
        [item(own.content, source.url)],
        [source],
        company,
      ),
    ).toEqual([]);
  });

  it("remove repetidas", () => {
    const quote = "A Loja Teste emprega 1.800 funcionários no Brasil.";
    expect(quotes([item(quote, news.url), item(quote, news.url)])).toEqual([
      quote,
    ]);
  });
});

describe("domínio compartilhado", () => {
  it.each([
    ["gov.br", "https://www.gov.br/fazenda/ti"],
    ["sp.gov.br", "https://cidade.sp.gov.br/ti"],
  ])("%s exige o nome do órgão no trecho", (domain, url) => {
    const text = "A secretaria mantém 120 servidores virtuais em produção.";
    const run = (names: string[]) =>
      quotedEvidenceForCompany(
        [item(text, url)],
        [{ title: "TI", url, content: text }],
        { names, domain },
      ).length;
    expect(run(["Órgão Teste"])).toBe(0);
    expect(run(["Secretaria"])).toBe(0);
    expect(run(["secretaria"])).toBe(1);
  });
});

describe("repeatsQuote", () => {
  const base = "Nossa operação conta com 80 servidores virtuais";
  it("trata recortes do mesmo trecho como repetidos", () => {
    expect(repeatsQuote(`${base}.`, base)).toBe(true);
    expect(repeatsQuote(base, `${base} em produção.`)).toBe(true);
    expect(repeatsQuote(`${base} em produção.`, base)).toBe(true);
  });
  it("mantém recorte com número novo e trecho diferente", () => {
    expect(repeatsQuote(`${base} e 1.800 funcionários`, base)).toBe(false);
    expect(repeatsQuote("Outro trecho qualquer da página", base)).toBe(false);
  });
});

describe("evidenceIdFor", () => {
  it("é um UUID estável que muda com empresa, fonte e citação", () => {
    const id = evidenceIdFor("c1", "u1", "q1");
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(evidenceIdFor("c1", "u1", "q1")).toBe(id);
    expect(
      new Set([
        id,
        evidenceIdFor("c2", "u1", "q1"),
        evidenceIdFor("c1", "u2", "q1"),
        evidenceIdFor("c1", "u1", "q2"),
      ]).size,
    ).toBe(4);
  });
});
