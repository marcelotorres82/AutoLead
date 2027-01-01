import { describe, expect, it } from "vitest";
import type { EvidenceRecord } from "@/lib/evidence-intelligence";
import { evaluateProductFit, type AkamaiProduct } from "@/lib/product-fit";

const ACME = { names: ["Acme Logística S.A.", "Acme"], domain: "acme.com.br" };

function fact(
  claim: string,
  overrides: Partial<EvidenceRecord> = {},
): EvidenceRecord {
  return {
    type: "other",
    statementKind: "FACT",
    claim,
    sourceUrl: `https://jornal.exemplo.com.br/${encodeURIComponent(claim).slice(0, 60)}`,
    collectedAt: "2026-12-12T10:00:00.000Z",
    confidence: 90,
    sourceQuality: 90,
    freshnessScore: 90,
    verified: true,
    relevantSolutions: [],
    ...overrides,
  };
}

const USERS = fact("A companhia tem 1.200 usuários internos.");

function status(
  product: AkamaiProduct,
  evidence: EvidenceRecord[],
  company: typeof ACME | undefined = ACME,
  icpScore = 62,
) {
  return evaluateProductFit({ evidence, icpScore, company }).products[product]
    .status;
}

describe("dado próprio em trecho que cita clientes (#4)", () => {
  it.each([
    "A Acme tem 5.000 funcionários e desenvolve soluções para clientes corporativos.",
    "A Acme, fornecedora de soluções para clientes corporativos, tem 5.000 funcionários.",
    "A Acme desenvolve soluções para clientes corporativos e tem 5.000 funcionários.",
    "Acme Logística S.A. emprega mais de 5.000 funcionários, oferece fretes para clientes.",
    "Novidades para clientes. A Acme conta com 5.000 funcionários.",
    "Acme has 5,000 employees and provides logistics for its customers.",
  ])("empregados da empresa decidem: %s", (claim) => {
    expect(status("Workforce Protector", [fact(claim), USERS])).toBe(
      "CONFIRMED",
    );
  });

  it.each([
    [1500, "INSUFFICIENT"],
    [1501, "CONFIRMED"],
  ])("fronteira de empregados preservada: %i", (count, expected) => {
    const claim = `A Acme tem ${count} funcionários e oferece fretes para clientes.`;
    expect(status("Workforce Protector", [fact(claim), USERS])).toBe(expected);
  });

  it.each([
    [999, "INSUFFICIENT"],
    [1000, "CONFIRMED"],
  ])("fronteira de usuários preservada: %i", (count, expected) => {
    const evidence = [
      fact("A Acme tem 5.000 funcionários."),
      fact(
        `A Acme tem ${count} usuários internos e oferece fretes para clientes.`,
      ),
    ];
    expect(status("Workforce Protector", evidence)).toBe(expected);
  });

  it.each([
    [49, "INSUFFICIENT"],
    [50, "CONFIRMED"],
  ])("fronteira de servidores preservada: %i", (count, expected) => {
    const claim = `A Acme possui ${count} servidores físicos e oferece fretes para clientes.`;
    expect(status("Guardicore", [fact(claim)])).toBe(expected);
  });

  it("ICP abaixo de 50 continua sem confirmar", () => {
    const claim =
      "A Acme possui 80 servidores físicos e oferece fretes para clientes.";
    expect(status("Guardicore", [fact(claim)], ACME, 49)).not.toBe("CONFIRMED");
  });
});

describe("dado que pode ser do cliente continua pendente (#4)", () => {
  it.each([
    "A Acme oferece software para clientes com 5.000 funcionários.",
    "A Acme oferece software para clientes que têm 5.000 funcionários.",
    "A Acme oferece software para clientes e um deles tem 5.000 funcionários.",
    "A Acme oferece software para clientes como a Beta e tem 5.000 funcionários.",
    "A Acme tem 5.000 funcionários de clientes na plataforma.",
    "A Acme tem 5.000 funcionários e terceirizados de clientes.",
    "A Acme, especialista em folha de pagamento para clientes, tem 50.000 funcionários dos clientes na base.",
    // Parte do quadro: não pode reprovar.
    "A Acme desenvolve soluções para clientes corporativos e tem 300 funcionários na área de tecnologia.",
    "A Acme desenvolve soluções para clientes corporativos e tem 300 funcionários em home office.",
    "Soluções para clientes. A Acme tem 300 funcionários no time de engenharia.",
    "Acme provides logistics for customers and has 300 employees in its support team.",
    "A Acme Argentina tem 900 funcionários e oferece fretes para clientes.",
    "A unidade Acme Campinas tem 900 funcionários e oferece fretes para clientes.",
    "A Beta tem 5.000 funcionários e oferece fretes para clientes.",
    "Soluções para clientes. A empresa tem 5.000 funcionários.",
    "Case de sucesso para clientes. A Acme tem 5.000 funcionários.",
    "Soluções para clientes. Tem 5.000 funcionários.",
  ])("empregados: %s", (claim) => {
    expect(status("Workforce Protector", [fact(claim), USERS])).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it.each([
    "A Acme gerencia 2.000 servidores virtuais para clientes.",
    "A Acme opera 2.000 servidores virtuais e oferece nuvem para clientes.",
    "A Acme tem 2.000 servidores virtuais para clientes.",
    "A Acme oferece nuvem para clientes. São 2.000 servidores virtuais.",
    "A Acme oferece nuvem para clientes e tem 2.000 servidores virtuais dos clientes sob gestão.",
    "A Acme oferece nuvem para clientes e tem 2.000 servidores virtuais contratados por empresas.",
    "A Acme, provedora de nuvem para clientes corporativos, tem 2.000 servidores virtuais.",
    "A Acme tem 2.000 servidores virtuais e vende essa capacidade para clientes.",
    "A Acme possui 2.000 servidores virtuais e oferece todos para clientes corporativos.",
    "A Acme oferece fretes para clientes e tem 10 servidores físicos dedicados a essa função.",
    "Serviços para clientes. A Acme tem 12 servidores físicos no data center de contingência.",
  ])("servidores: %s", (claim) => {
    expect(status("Guardicore", [fact(claim)])).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    "A Acme oferece software de ponto para clientes e tem 20.000 usuários corporativos.",
    "A Acme oferece software de ponto para clientes e tem 300 usuários corporativos no plano premium.",
  ])("usuários do produto vendido: %s", (claim) => {
    const employees = fact("A Acme tem 5.000 funcionários.");
    expect(status("Workforce Protector", [employees, fact(claim)])).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it.each([
    [
      "Guardicore",
      "A Acme tem 2.000 servidores virtuais",
      "A Acme tem 2.000 servidores virtuais de clientes em sua sede.",
    ],
    [
      "Guardicore",
      "A Acme tem 2.000 servidores virtuais.",
      "Os 2.000 servidores virtuais são de clientes.",
    ],
    [
      "Workforce Protector",
      "A Acme tem 5.000 funcionários.",
      "A Acme tem 5.000 funcionários de clientes na plataforma.",
    ],
    [
      "Workforce Protector",
      "A Acme tem 300 funcionários",
      "A Acme tem 300 funcionários de clientes alocados em sua sede.",
    ],
    [
      "WAAP",
      "A Acme lançou um portal para clientes",
      "A Acme lançou um portal para clientes da Beta.",
    ],
  ] as const)(
    "%s: a fonte completa desmente o recorte: %s",
    (product, claim, excerpt) => {
      expect(status(product, [fact(claim, { excerpt }), USERS])).toBe(
        "PENDING_QUALIFICATION",
      );
    },
  );

  // Achados do Sourcery no PR #33.
  it.each([
    [
      "Guardicore",
      "A Acme tem 80 servidores físicos. Os servidores são de clientes.",
    ],
    [
      "Guardicore",
      "A Acme tem 80 servidores físicos. Eles pertencem a clientes. Fretes para clientes.",
    ],
    ["WAAP", "A Acme lançou um portal para clientes. O portal foi desativado."],
    [
      "WAAP",
      "A Acme lançou um portal para clientes. Ele foi descontinuado em 2025.",
    ],
    [
      "API Security",
      "A Acme tem API para clientes. A API ainda está em homologação.",
    ],
  ] as const)("%s: outra frase da alegação desmente: %s", (product, claim) => {
    expect(status(product, [fact(claim)])).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    "Casos de uso e fretes para clientes.",
    "Use cases for customers.",
    "Fretes para clientes. A equipe de TI fica em Campinas.",
    "Fretes para clientes. Mantém data center próprio.",
    "Fretes para clientes. Entregou 80 pedidos em maio.",
  ])("menção sem relação não bloqueia: %s", (excerpt) => {
    const claim = "A Acme possui 80 servidores físicos.";
    expect(status("Guardicore", [fact(claim, { excerpt })])).toBe("CONFIRMED");
  });

  it("no site oficial, o caso de outra empresa não confirma", () => {
    const claim =
      "Soluções para clientes: veja mais. A Beta tem 5.000 funcionários.";
    const sourceUrl = "https://www.acme.com.br/blog";
    expect(
      status("Workforce Protector", [fact(claim, { sourceUrl }), USERS]),
    ).toBe("PENDING_QUALIFICATION");
  });

  it("a menção só no excerpt também exige a empresa como sujeito", () => {
    const excerpt = "Fretes para clientes.";
    expect(
      status("Guardicore", [fact("Opera 80 servidores físicos.", { excerpt })]),
    ).toBe("PENDING_QUALIFICATION");
    expect(
      status("Guardicore", [
        fact("A Acme possui 80 servidores físicos.", { excerpt }),
      ]),
    ).toBe("CONFIRMED");
    // Provedor de hospedagem: os servidores podem ser o que ele vende.
    expect(
      status("Guardicore", [
        fact("A Acme possui 80 servidores físicos.", {
          excerpt: "Hospedagem para clientes.",
        }),
      ]),
    ).toBe("PENDING_QUALIFICATION");
  });

  it("sem identidade da empresa, nada muda", () => {
    const claim =
      "A Acme possui 80 servidores físicos e oferece fretes para clientes.";
    const report = evaluateProductFit({
      evidence: [fact(claim)],
      icpScore: 62,
    });
    expect(report.products.Guardicore.status).toBe("PENDING_QUALIFICATION");
  });
});

describe("superfície web e API em trecho que cita clientes (#4)", () => {
  it.each([
    ["WAAP", "A Acme lançou um portal para clientes."],
    ["WAAP", "A Acme oferece internet banking para seus clientes."],
    ["API Security", "A Acme disponibiliza APIs públicas para clientes."],
    ["API Security", "Acme offers an API for its customers."],
    ["WAAP", "Fretes para clientes. A Acme opera e-commerce próprio."],
  ] as const)("%s confirma: %s", (product, claim) => {
    expect(status(product, [fact(claim)])).toBe("CONFIRMED");
  });

  it.each([
    ["WAAP", "A Acme desenvolve portal para clientes."],
    [
      "WAAP",
      "Desenvolvimento para clientes. A Acme tem experiência em e-commerce.",
    ],
    [
      "WAAP",
      "Soluções para clientes. A Acme tem projetos de e-commerce no portfólio.",
    ],
    ["WAAP", "Fretes para clientes. A Acme tem planos de lançar um portal."],
    [
      "WAAP",
      "Fretes para clientes. A Acme tem vaga para analista de e-commerce.",
    ],
    ["WAAP", "Fretes para clientes. A Acme tem loja no marketplace da Beta."],
    [
      "API Security",
      "Consultoria para clientes. A Acme tem especialistas em APIs e integração.",
    ],
    [
      "API Security",
      "Soluções para clientes. A Acme tem parceria com a Beta, líder em API.",
    ],
    ["WAAP", "A Acme oferece portal white label para clientes."],
    ["WAAP", "A Acme oferece portal corporativo para clientes."],
    ["API Security", "A Acme oferece API gateway para clientes."],
    ["API Security", "Acme offers API management for customers."],
    [
      "API Security",
      "A Acme lançou um portal para clientes e presta consultoria em APIs.",
    ],
    [
      "WAAP",
      "A Acme lançou uma API para clientes e vende soluções de e-commerce.",
    ],
    ["WAAP", "A Acme disponibiliza API para clientes montarem seu e-commerce."],
    ["WAAP", "A Acme lançou um portal para clientes da Beta."],
    ["WAAP", "A Acme tem portal para clientes desativado desde 2024."],
    ["WAAP", "A Acme lançou um portal para clientes, hoje desativado."],
    ["WAAP", "A Acme oferece e-commerce para clientes."],
    ["WAAP", "A Beta lançou um portal para clientes."],
    ["WAAP", "A Acme vai lançar um portal para clientes."],
    ["API Security", "A Acme tem API para clientes em homologação."],
    ["API Security", "A Acme integra APIs para clientes."],
    ["API Security", "Case para clientes: a Acme tem API pública."],
    [
      "API Security",
      "A Acme tem portal para clientes e cria APIs para clientes.",
    ],
  ] as const)("%s não confirma: %s", (product, claim) => {
    expect(status(product, [fact(claim)])).toBe("PENDING_QUALIFICATION");
  });
});
