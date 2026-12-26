import { describe, expect, it } from "vitest";
import type { EvidenceRecord } from "@/lib/evidence-intelligence";
import {
  evaluateProductFit,
  extractMetricObservations,
} from "@/lib/product-fit";

const COLLECTED = "2026-12-12T10:00:00.000Z";

function fact(
  claim: string,
  overrides: Partial<EvidenceRecord> = {},
): EvidenceRecord {
  return {
    type: "other",
    statementKind: "FACT",
    claim,
    sourceUrl: `https://www.exemplo.com.br/ri/${encodeURIComponent(claim).slice(0, 40)}`,
    collectedAt: COLLECTED,
    publishedAt: "2026-11-30T00:00:00.000Z",
    confidence: 90,
    sourceQuality: 90,
    freshnessScore: 90,
    verified: true,
    relevantSolutions: [],
    ...overrides,
  };
}

const ICP_OK = 62;

function status(
  product: "WAAP" | "API Security" | "Guardicore" | "Workforce Protector",
  evidence: EvidenceRecord[],
  icpScore: number | undefined = ICP_OK,
) {
  return evaluateProductFit({ evidence, icpScore }).products[product];
}

describe("Guardicore — mínimo de 50 servidores comprovados", () => {
  it("49 servidores é insuficiente", () => {
    expect(
      status("Guardicore", [fact("A empresa opera 49 servidores físicos.")])
        .status,
    ).toBe("INSUFFICIENT");
  });

  it("50 servidores confirma", () => {
    const result = status("Guardicore", [
      fact("A empresa opera 50 servidores virtuais em data center próprio."),
    ]);
    expect(result.status).toBe("CONFIRMED");
    expect(result.metrics[0]).toMatchObject({
      metric: "servers",
      min: 50,
      max: 50,
      sourceUrl: expect.stringContaining("https://"),
      date: "2026-11-30T00:00:00.000Z",
    });
  });

  it("aceita formatos com separador de milhar e 'mil'", () => {
    expect(
      status("Guardicore", [fact("Parque com 1.200 VMs em nuvem híbrida.")])
        .status,
    ).toBe("CONFIRMED");
    expect(
      status("Guardicore", [fact("Mais de 2 mil máquinas virtuais.")]).status,
    ).toBe("CONFIRMED");
  });

  it("dado ausente fica pendente, nunca zero", () => {
    const result = status("Guardicore", [fact("Empresa de logística.")]);
    expect(result.status).toBe("PENDING_QUALIFICATION");
    expect(result.reasons.join(" ")).toMatch(/não é tratado como zero/);
  });

  it("não infere servidores de endpoints nem de empregados", () => {
    expect(
      status("Guardicore", [
        fact("A empresa protege 5.000 endpoints e tem 3.000 funcionários."),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("'servidores públicos' são empregados, não servidores de TI", () => {
    const report = evaluateProductFit({
      evidence: [fact("O órgão conta com 4.000 servidores públicos.")],
      icpScore: ICP_OK,
    });
    expect(report.products.Guardicore.status).toBe("PENDING_QUALIFICATION");
    const employees = extractMetricObservations([
      fact("O órgão conta com 4.000 servidores públicos."),
    ]).filter((o) => o.metric === "employees");
    expect(employees[0]?.min).toBe(4000);
  });

  it("'mais de 40' não comprova 50 e fica pendente", () => {
    expect(
      status("Guardicore", [fact("Mais de 40 servidores físicos.")]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("valor aproximado não confirma", () => {
    expect(
      status("Guardicore", [fact("Cerca de 300 servidores virtuais.")]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("fontes conflitantes ficam pendentes", () => {
    const result = status("Guardicore", [
      fact("A empresa opera 30 servidores físicos.", {
        sourceUrl: "https://a.exemplo.com.br/x",
      }),
      fact("A empresa opera 400 servidores virtuais.", {
        sourceUrl: "https://b.exemplo.com.br/y",
      }),
    ]);
    expect(result.status).toBe("PENDING_QUALIFICATION");
    expect(result.reasons.join(" ")).toMatch(/conflitantes/);
  });

  it("métrica de CVE/contexto global não pertence à empresa", () => {
    expect(
      status("Guardicore", [
        fact(
          "CVE-2026-1234 afeta 10.000 servers expostos na internet no mundo.",
        ),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("hipótese ou evidência não verificada não decide", () => {
    expect(
      status("Guardicore", [
        fact("Provavelmente 500 servidores virtuais.", {
          statementKind: "INFERENCE",
        }),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
    expect(
      status("Guardicore", [
        fact("500 servidores virtuais.", { verified: false }),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("duplicata da mesma fonte não conta duas vezes", () => {
    const item = fact("A empresa opera 120 servidores físicos.");
    const result = status("Guardicore", [item, { ...item }]);
    expect(result.status).toBe("CONFIRMED");
    expect(result.metrics).toHaveLength(1);
  });
});

describe("Workforce Protector — >1500 empregados e >=1000 usuários", () => {
  const users1000 = fact("A companhia tem 1.000 usuários corporativos.", {
    sourceUrl: "https://www.exemplo.com.br/users",
  });

  it("1500 empregados é insuficiente (precisa ser mais de 1500)", () => {
    expect(
      status("Workforce Protector", [
        fact("Quadro de 1.500 colaboradores."),
        users1000,
      ]).status,
    ).toBe("INSUFFICIENT");
  });

  it("1501 empregados e 1000 usuários confirma", () => {
    expect(
      status("Workforce Protector", [
        fact("Quadro de 1.501 colaboradores."),
        users1000,
      ]).status,
    ).toBe("CONFIRMED");
  });

  it("999 usuários é insuficiente", () => {
    expect(
      status("Workforce Protector", [
        fact("Quadro de 3.000 colaboradores."),
        fact("A companhia tem 999 usuários corporativos.", {
          sourceUrl: "https://www.exemplo.com.br/users999",
        }),
      ]).status,
    ).toBe("INSUFFICIENT");
  });

  it("'mais de 1.500 funcionários' comprova o limite exclusivo", () => {
    expect(
      status("Workforce Protector", [
        fact("A empresa tem mais de 1.500 funcionários."),
        users1000,
      ]).status,
    ).toBe("CONFIRMED");
  });

  it("não infere usuários a partir de empregados", () => {
    const result = status("Workforce Protector", [
      fact("A empresa tem 8.000 funcionários."),
    ]);
    expect(result.status).toBe("PENDING_QUALIFICATION");
    expect(result.reasons.join(" ")).toMatch(/usuários corporativos/);
  });

  it("usuários de aplicativo (clientes) não são usuários corporativos", () => {
    expect(
      status("Workforce Protector", [
        fact("A empresa tem 8.000 funcionários."),
        fact("O app tem 2 milhões de usuários.", {
          sourceUrl: "https://www.exemplo.com.br/app",
        }),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });
});

describe("WAAP e API Security — evidência de superfície relevante", () => {
  it("confirma WAAP com fato verificado de aplicação web", () => {
    const result = status("WAAP", [
      fact("A rede opera e-commerce com checkout próprio.", {
        type: "ecommerce",
      }),
    ]);
    expect(result.status).toBe("CONFIRMED");
    expect(result.evidence[0]?.sourceUrl).toMatch(/^https:/);
  });

  it("confirma API Security com portal de desenvolvedores verificado", () => {
    expect(
      status("API Security", [
        fact(
          "O banco publica APIs de Open Finance no portal de desenvolvedores.",
        ),
      ]).status,
    ).toBe("CONFIRMED");
  });

  it("inferência sobre APIs fica pendente", () => {
    expect(
      status("API Security", [
        fact("Provavelmente expõe APIs para parceiros.", {
          statementKind: "INFERENCE",
        }),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("sem evidência fica pendente", () => {
    expect(status("WAAP", []).status).toBe("PENDING_QUALIFICATION");
  });
});

describe("gate de ICP mínimo 50", () => {
  const strong = [
    fact("A empresa opera 500 servidores virtuais."),
    fact("A rede opera e-commerce com checkout próprio.", {
      sourceUrl: "https://www.exemplo.com.br/loja",
    }),
  ];

  it("ICP 49 impede confirmação", () => {
    const report = evaluateProductFit({ evidence: strong, icpScore: 49 });
    expect(report.products.Guardicore.status).toBe("PENDING_QUALIFICATION");
    expect(report.products.WAAP.status).toBe("PENDING_QUALIFICATION");
    expect(report.products.Guardicore.reasons.join(" ")).toMatch(/ICP 49/);
  });

  it("ICP 50 permite confirmação", () => {
    const report = evaluateProductFit({ evidence: strong, icpScore: 50 });
    expect(report.products.Guardicore.status).toBe("CONFIRMED");
    expect(report.products.WAAP.status).toBe("CONFIRMED");
  });

  it("ICP baixo mantém insuficiente quando o critério falha", () => {
    const report = evaluateProductFit({
      evidence: [fact("A empresa opera 10 servidores físicos.")],
      icpScore: 20,
    });
    expect(report.products.Guardicore.status).toBe("INSUFFICIENT");
  });

  it("ICP ausente não confirma", () => {
    const report = evaluateProductFit({ evidence: strong });
    expect(report.products.Guardicore.status).toBe("PENDING_QUALIFICATION");
  });
});

describe("regressões da revisão independente", () => {
  const users = fact("A companhia tem 1.200 usuários internos.", {
    sourceUrl: "https://www.exemplo.com.br/usuarios",
  });

  it.each([
    "Possui 10-60 servers.",
    "Opera entre 10 e 60 servidores físicos.",
    "Em torno de 80 servidores físicos.",
    "Por volta de 80 servidores físicos.",
    "Aprox. 80 servidores físicos.",
    "Opera 80 servidores físicos (estimativa).",
    "Under 80 servers.",
    "Abaixo de 80 servidores físicos.",
    "Gerencia 2.000 servers para seus clientes.",
  ])("Guardicore não confirma: %s", (claim) => {
    expect(status("Guardicore", [fact(claim)]).status).not.toBe("CONFIRMED");
  });

  it.each([
    "Tem 1.001-5.000 funcionários.",
    "Tem entre 1.000 e 2.000 funcionários.",
    "Funcionários: 1.001-5.000",
    "Em torno de 1.600 funcionários.",
    "O grupo controlador tem 20 mil funcionários.",
    "2 mil funcionários globally.",
  ])("Workforce Protector não confirma: %s", (claim) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).not.toBe(
      "CONFIRMED",
    );
  });

  it.each([
    "49+ servers.",
    "+49 servidores físicos.",
    "49 servidores físicos e 30 servidores virtuais.",
  ])("Guardicore não reprova contagem aberta ou parcial: %s", (claim) => {
    expect(status("Guardicore", [fact(claim)]).status).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it("'+ de 49 servidores' confirma 50", () => {
    expect(
      status("Guardicore", [fact("+ de 49 servidores físicos.")]).status,
    ).toBe("CONFIRMED");
  });

  it("'+ de 1.500 funcionários' confirma o limite exclusivo", () => {
    expect(
      status("Workforce Protector", [fact("+ de 1.500 funcionários."), users])
        .status,
    ).toBe("CONFIRMED");
  });

  it("'1.500+ funcionários' fica pendente, não insuficiente", () => {
    expect(
      status("Workforce Protector", [fact("1.500+ funcionários."), users])
        .status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("separador de milhar com espaço: '1 600 funcionários'", () => {
    expect(
      status("Workforce Protector", [fact("Tem 1 600 funcionários."), users])
        .status,
    ).toBe("CONFIRMED");
  });

  it.each([
    ["WAAP", "A empresa não possui e-commerce nem portal."],
    ["API Security", "A empresa não expõe APIs."],
    ["WAAP", "Notícia: portal G1 cita a empresa."],
  ] as const)(
    "%s não confirma negação ou menção de mídia: %s",
    (product, claim) => {
      expect(status(product, [fact(claim)]).status).toBe(
        "PENDING_QUALIFICATION",
      );
    },
  );
});

describe("tags amplas não confirmam WAAP/API (revisão Codex)", () => {
  it("app móvel marcado como API Security fica pendente", () => {
    expect(
      status("API Security", [
        fact("A empresa lançou um aplicativo para motoristas.", {
          type: "mobile_app",
          relevantSolutions: ["API Security"],
        }),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("tipo 'integration' sem API explícita fica pendente", () => {
    expect(
      status("API Security", [
        fact("A empresa concluiu a integração com o ERP.", {
          type: "integration",
          relevantSolutions: ["API Security"],
        }),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("tag WAAP por 'pagamento' sem aplicação web fica pendente", () => {
    expect(
      status("WAAP", [
        fact("A empresa renegociou prazos de pagamento.", {
          relevantSolutions: ["WAAP"],
        }),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });
});

describe("regressões da revisão Sourcery", () => {
  const users = fact("A companhia tem 1.200 usuários internos.", {
    sourceUrl: "https://www.exemplo.com.br/usuarios",
  });

  it("contagem negada de empregados não confirma", () => {
    expect(
      status("Workforce Protector", [
        fact("A empresa não tem 2.000 funcionários."),
        users,
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it("texto do excerpt alheio à alegação não confirma", () => {
    expect(
      status("Guardicore", [
        fact("A empresa atua em logística.", {
          excerpt:
            "A empresa atua em logística. O concorrente opera 900 servidores virtuais.",
        }),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
    expect(
      status("API Security", [
        fact("A empresa atua em logística.", {
          excerpt: "A empresa atua em logística. Parceiros publicam APIs.",
        }),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    "Cerca de 10-60 servidores físicos.",
    "Entre 60 e 90 servidores físicos (estimativa).",
  ])("faixa aproximada não decide: %s", (claim) => {
    const result = status("Guardicore", [fact(claim)]);
    expect(result.status).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    "No máximo 80 servidores físicos.",
    "At most 80 servers.",
    "No more than 80 servers.",
  ])("limite superior não confirma: %s", (claim) => {
    expect(status("Guardicore", [fact(claim)]).status).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it("'no máximo 40 servidores' reprova", () => {
    expect(
      status("Guardicore", [fact("No máximo 40 servidores físicos.")]).status,
    ).toBe("INSUFFICIENT");
  });

  it.each(["Vende 5.000 seats.", "Tem 5.000 contas de usuários."])(
    "seats/contas genéricas não são usuários corporativos: %s",
    (claim) => {
      expect(
        status("Workforce Protector", [
          fact("Tem 3.000 funcionários."),
          fact(claim, { sourceUrl: "https://www.exemplo.com.br/seats" }),
        ]).status,
      ).toBe("PENDING_QUALIFICATION");
    },
  );

  it("limite aberto vira null no JSON exportado", () => {
    const result = status("Guardicore", [
      fact("Mais de 100 servidores físicos."),
    ]);
    const exported = JSON.parse(JSON.stringify(result)) as {
      metrics: Array<{ min: number; max: number | null }>;
    };
    expect(exported.metrics[0]).toMatchObject({ min: 101, max: null });
    expect(result.status).toBe("CONFIRMED");
  });

  it("inferência anterior não suprime fato verificado duplicado", () => {
    const claim = "A empresa opera 120 servidores físicos.";
    const sourceUrl = "https://www.exemplo.com.br/ri";
    expect(
      status("Guardicore", [
        fact(claim, { sourceUrl, statementKind: "INFERENCE" }),
        fact(claim, { sourceUrl }),
      ]).status,
    ).toBe("CONFIRMED");
  });

  it("superfície afirmada e negada por fontes verificadas fica pendente", () => {
    const result = status("WAAP", [
      fact("A rede opera e-commerce com checkout próprio.", {
        sourceUrl: "https://a.exemplo.com.br/loja",
      }),
      fact("A empresa não possui e-commerce.", {
        sourceUrl: "https://b.exemplo.com.br/sobre",
      }),
    ]);
    expect(result.status).toBe("PENDING_QUALIFICATION");
    expect(result.reasons.join(" ")).toMatch(/conflitantes/);
  });
});

describe("movimentação, parte e plano não são o total da empresa", () => {
  const users = fact("A companhia tem 1.200 usuários internos.", {
    sourceUrl: "https://www.exemplo.com.br/usuarios",
  });

  it.each([
    "A empresa demitiu 300 funcionários.",
    "A empresa demitiu 2.000 funcionários.",
    "Demissão de 250 empregados.",
    "300 funcionários foram demitidos.",
    "Laid off 300 employees.",
    "Contratou 200 colaboradores em 2026.",
    "Vai contratar 1.600 colaboradores até 2027.",
    "A nova sede terá 400 funcionários.",
    "Vai expandir o quadro para 2.000 funcionários.",
    "Treinou 2.000 colaboradores em segurança.",
    "Reduziu o quadro em 2.000 funcionários.",
    "Já teve 2.000 funcionários.",
    "A fábrica de Betim emprega 800 funcionários.",
  ])("Workforce Protector fica pendente: %s", (claim) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it.each([
    ["Tem 1.700 funcionários após demitir 300 funcionários.", "CONFIRMED"],
    ["Demitiu 300 pessoas e tem 1.700 funcionários.", "CONFIRMED"],
    ["Após a contratação recente, tem 1.501 funcionários.", "CONFIRMED"],
    ["Ao final de 2025, a companhia tinha 8.000 funcionários.", "CONFIRMED"],
    ["Tem 1.400 funcionários após demitir 300 funcionários.", "INSUFFICIENT"],
    ["Reduziu o quadro para 1.400 funcionários.", "INSUFFICIENT"],
  ])("o total atual continua decidindo: %s", (claim, expected) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      expected,
    );
  });

  it.each([
    ["Migrou 40 servidores virtuais para a nuvem.", "PENDING_QUALIFICATION"],
    ["30 servidores virtuais foram atingidos.", "PENDING_QUALIFICATION"],
    ["Comprou 20 servidores físicos.", "PENDING_QUALIFICATION"],
    ["Planeja adquirir 60 servidores físicos.", "PENDING_QUALIFICATION"],
    ["Desativou 80 servidores físicos.", "PENDING_QUALIFICATION"],
    ["Migrou 80 servidores virtuais para a nuvem.", "CONFIRMED"],
  ])("Guardicore: %s", (claim, expected) => {
    expect(status("Guardicore", [fact(claim)]).status).toBe(expected);
  });

  it("demissões não conflitam com o total comprovado em outra fonte", () => {
    const result = status("Workforce Protector", [
      fact("A empresa tem 5.000 funcionários."),
      fact("A empresa demitiu 300 funcionários."),
      users,
    ]);
    expect(result.status).toBe("CONFIRMED");
  });

  it("explica por que o número foi ignorado", () => {
    const [flow] = extractMetricObservations([
      fact("A empresa demitiu 300 funcionários."),
    ]);
    expect(flow).toMatchObject({ decisive: false, min: 300 });
    expect(flow?.ignoredReason).toMatch(/movimentação/);
  });

  it.each([
    ["WAAP", "A empresa planeja lançar e-commerce em 2027."],
    ["WAAP", "Encerrou seu e-commerce em 2025."],
    ["API Security", "Pretende publicar APIs para parceiros."],
  ] as const)("%s não confirma superfície não atual: %s", (product, claim) => {
    expect(status(product, [fact(claim)]).status).toBe("PENDING_QUALIFICATION");
  });

  it("superfície atual confirma mesmo com outro plano na mesma frase", () => {
    const item = fact("Opera e-commerce próprio e planeja lançar APIs.");
    expect(status("WAAP", [item]).status).toBe("CONFIRMED");
    expect(status("API Security", [item]).status).toBe("PENDING_QUALIFICATION");
  });

  // Achados da revisão independente: a regra não pode afrouxar nem apagar totais.
  it.each([
    ["A empresa possui 800 funcionários contratados.", "INSUFFICIENT"],
    ["Comprou a Acme em 2020 e hoje tem 1.200 funcionários.", "INSUFFICIENT"],
    ["Demitiu 200 de seus 1.200 funcionários.", "INSUFFICIENT"],
    ["Fábrica de calçados com 300 funcionários.", "INSUFFICIENT"],
    ["Reduziu o quadro a 1.400 funcionários.", "INSUFFICIENT"],
    [
      "Após cortes a empresa conta atualmente com 1.200 funcionários.",
      "INSUFFICIENT",
    ],
    ["Após as demissões restam 1.200 funcionários.", "INSUFFICIENT"],
    ["Comprou a rival e fechou o ano com 1.200 funcionários.", "INSUFFICIENT"],
    [
      "Aumentou a receita em 20% com apenas 1.200 funcionários.",
      "INSUFFICIENT",
    ],
    ["Vai pagar bônus aos 1.200 funcionários.", "INSUFFICIENT"],
    ["A empresa deve salários a 1.200 funcionários.", "INSUFFICIENT"],
    [
      "Acme acquired Beta in 2020 and now totals 1,200 employees.",
      "INSUFFICIENT",
    ],
    ["A fábrica de calçados Acme tem 300 funcionários.", "INSUFFICIENT"],
    ["A filial do Brasil tem 1.200 funcionários.", "INSUFFICIENT"],
    ["A empresa contrata 1.200 funcionários em regime CLT.", "INSUFFICIENT"],
    ["Demitiu 300 funcionários e hoje tem 1.200 funcionários.", "INSUFFICIENT"],
  ])("total baixo reprova e conflita com outra fonte: %s", (claim, alone) => {
    const other = fact("A empresa tem 5.000 funcionários.");
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      alone,
    );
    expect(
      status("Workforce Protector", [fact(claim), other, users]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    "Tem 900 funcionários em São Paulo e contratou outros 800 funcionários no Rio.",
    "Tinha 1.400 funcionários e contratou 200 funcionários em 2026.",
    "Treinou 900 funcionários da matriz e tem 800 funcionários nas filiais.",
    "The company used to have 2,000 employees.",
    "The company will have 2,000 employees by 2027.",
    "Acme plans to have 2,000 employees.",
    "A empresa demite 2.000 funcionários.",
    "Demitirá 2.000 funcionários.",
    "Contratará 2.000 colaboradores.",
    "Deve chegar a 2.000 funcionários em 2027.",
    "Ampliou o quadro em 2.000 funcionários.",
    "2,000 employees have been laid off.",
    "Adquiriu empresa com 2.000 funcionários.",
    "Demissão dos 300 funcionários da matriz.",
    "Demitiu 1.200 funcionários em São Paulo e 900 funcionários no Rio.",
    "Demissões atingem 300 funcionários em São Paulo e outros 200 funcionários no Rio.",
    "Demitiu 300 funcionários em São Paulo, 200 funcionários no Rio.",
    "Demitiu 300 funcionários em São José dos Campos e 200 funcionários em Betim.",
    "Cortou 300 funcionários no primeiro semestre de 2025 e mais 200 funcionários no segundo.",
    "Vendeu a filial e demitiu 300 funcionários, além de 200 colaboradores temporários.",
    "Reduziu custos na matriz de 900 funcionários e mantém 800 funcionários nas filiais.",
  ])("empregados inconclusivos: %s", (claim) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it.each([
    "Demitiu 300 dos 5.000 funcionários.",
    "Laid off 300 of its 5,000 employees.",
    "Cortou 10% dos seus 8.000 funcionários.",
    "Tem 2.000 funcionários contratados em regime CLT.",
    "Treinou todos os seus 2.000 funcionários.",
    "O banco vai distribuir PLR a seus 3.000 funcionários.",
    "Os 3.000 funcionários serão transferidos para a nova sede.",
    "Após demissões a empresa está com 1.700 funcionários.",
    "Após demissões a companhia tinha 1.700 funcionários.",
    "Reduziu o quadro em 10% e hoje são 1.600 funcionários.",
    "Vai oferecer plano de saúde aos 3.000 funcionários.",
    "Acme plans to give all 5,000 employees a bonus.",
    "Treinou os 2.000 funcionários em LGPD.",
    "Vai completar 50 anos com 3.000 funcionários.",
    "Após as demissões restam 1.700 funcionários.",
    "Após a contratação de executivos conta atualmente com 2.000 colaboradores.",
  ])("total comprovado continua confirmando: %s", (claim) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      "CONFIRMED",
    );
  });

  it.each([
    "Vai implantar MFA para seus 1.200 usuários internos.",
    "Contratou 1.200 licenças Microsoft 365.",
  ])("usuários comprovados: %s", (claim) => {
    expect(
      status("Workforce Protector", [
        fact("Tem 5.000 funcionários."),
        fact(claim, { sourceUrl: "https://www.exemplo.com.br/u" }),
      ]).status,
    ).toBe("CONFIRMED");
  });

  it.each([
    ["Vai modernizar seu parque de 80 servidores físicos.", "CONFIRMED"],
    ["Contratou 80 servidores virtuais na AWS.", "CONFIRMED"],
    [
      "Possui 40 servidores físicos e contratou 30 servidores virtuais na AWS.",
      "PENDING_QUALIFICATION",
    ],
    [
      "Virtualizou o ambiente e hoje tem 30 servidores físicos.",
      "INSUFFICIENT",
    ],
    ["Vai atualizar os 80 servidores físicos do data center.", "CONFIRMED"],
    [
      "Após a redução de custos restaram 30 servidores físicos.",
      "INSUFFICIENT",
    ],
    [
      "Reduziu a latência dos 40 servidores físicos e opera 30 servidores virtuais.",
      "PENDING_QUALIFICATION",
    ],
    [
      "Cortou custos ao consolidar 40 servidores físicos e 30 servidores virtuais.",
      "PENDING_QUALIFICATION",
    ],
    ["The company will have 60 servers.", "PENDING_QUALIFICATION"],
    ["80 servidores físicos serão adquiridos.", "PENDING_QUALIFICATION"],
  ])("servidores: %s", (claim, expected) => {
    expect(status("Guardicore", [fact(claim)]).status).toBe(expected);
  });

  it.each([
    ["WAAP", "Encerrou 2025 com crescimento de 20% no e-commerce."],
    ["WAAP", "Fechou o ano com R$ 1 bilhão em vendas no e-commerce."],
    ["WAAP", "Fechou lojas físicas e concentrou as vendas no e-commerce."],
    ["WAAP", "Vai abrir 10 lojas e já opera e-commerce próprio."],
    ["WAAP", "Vai lançar novos recursos no portal do cliente atual."],
    ["WAAP", "Vai implantar login único no portal do cliente."],
    ["WAAP", "Desativou login por senha no internet banking."],
    ["WAAP", "Vai implantar checkout expresso em seu e-commerce."],
    ["WAAP", "Vai lançar e-commerce B2B além da loja virtual atual."],
    ["WAAP", "Vai lançar marketplace e segue com a loja virtual própria."],
    ["WAAP", "Vai publicar APIs no portal do cliente já existente."],
    [
      "API Security",
      "Vai lançar portal para divulgar as 300 APIs já publicadas.",
    ],
    ["API Security", "Encerrou 2025 com 300 APIs publicadas."],
    ["API Security", "Vai lançar portal e já publica APIs para parceiros."],
  ] as const)("%s mantém superfície atual: %s", (product, claim) => {
    expect(status(product, [fact(claim)]).status).toBe("CONFIRMED");
  });

  it.each([
    "Lançará e-commerce em 2027.",
    "O e-commerce foi encerrado em 2025.",
    "Planeja o lançamento de e-commerce.",
    "Planeja lançar e-commerce com checkout próprio.",
  ])("WAAP não confirma: %s", (claim) => {
    expect(status("WAAP", [fact(claim)]).status).toBe("PENDING_QUALIFICATION");
  });
});

describe("total e superfície explícitos ao lado de movimentação (Codex, PR #23)", () => {
  const users = fact("A companhia tem 1.200 usuários internos.", {
    sourceUrl: "https://www.exemplo.com.br/usuarios",
  });

  it.each([
    [
      "Demitiu 300 funcionários e 5.000 funcionários seguem na empresa.",
      "CONFIRMED",
    ],
    [
      "Demitiu 300 funcionários e 1.501 funcionários seguem na empresa.",
      "CONFIRMED",
    ],
    [
      "Demitiu 300 funcionários e 1.500 funcionários seguem na empresa.",
      "INSUFFICIENT",
    ],
    [
      "Laid off 300 employees and 5,000 employees remain at the company.",
      "CONFIRMED",
    ],
    ["Treinou 200 funcionários e tem 1.400 funcionários.", "INSUFFICIENT"],
    [
      "Contratou 200 funcionários e hoje tem 1.500 funcionários.",
      "INSUFFICIENT",
    ],
    ["Contratou 200 funcionários e hoje tem 1.501 funcionários.", "CONFIRMED"],
    [
      "Vai contratar 200 funcionários e tem 1.400 funcionários no total.",
      "INSUFFICIENT",
    ],
    [
      "Já teve 2.000 funcionários e hoje tem 1.400 funcionários.",
      "INSUFFICIENT",
    ],
  ])("decide pelo total: %s", (claim, expected) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      expected,
    );
  });

  it.each([
    "Demitiu 300 funcionários e 2.000 funcionários no Rio.",
    "Demitiu 300 funcionários e 2.000 funcionários seguem na empresa até março.",
    "Demitiu 300 funcionários e 2.000 funcionários seguem em greve.",
    "Contratou 200 funcionários e tinha 1.400 funcionários.",
    "Contratou 800 funcionários no Rio e tem 900 funcionários em São Paulo.",
    "A unidade de Betim contratou 200 funcionários e tem 1.400 funcionários.",
    "Treinou 200 funcionários e a filial tem 1.400 funcionários.",
    "Treinou 200 funcionários do parceiro, que tem 1.400 funcionários.",
    "Treinou 200 funcionários e tem cerca de 1.400 funcionários.",
    // Achados da revisão independente: sujeito, local ou oração a mais.
    "O centro de distribuição de Cajamar contratou 200 funcionários e tem 1.400 funcionários.",
    "Em São Paulo, contratou 200 funcionários e tem 1.400 funcionários.",
    "Contratou 200 funcionários e, em Minas, tem 1.400 funcionários.",
    "Contratou 200 funcionários. No Brasil, emprega 1.400 funcionários.",
    "Comprou a Beta, que contratou 200 funcionários e tem 1.400 funcionários.",
    "A rival contratou 200 funcionários e tem 1.400 funcionários.",
    "A rival demitiu 300 funcionários e 5.000 funcionários seguem na empresa.",
    "The parent laid off 300 employees and 5,000 employees remain at the company.",
    "Contratou 300 funcionários e outros 1.200 funcionários seguem na empresa.",
    "Contratou 200 funcionários e tem 1.400 funcionários; o grupo soma 5 mil pessoas.",
    "Em 2015, demitiu 300 funcionários e 5.000 funcionários seguem na empresa.",
  ])("continua pendente: %s", (claim) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it.each([
    ["API Security", "Encerrou o marketplace e as APIs seguem ativas."],
    [
      "API Security",
      "Encerrou o marketplace e suas APIs públicas estão no ar.",
    ],
    ["API Security", "Shut down its marketplace and the APIs remain active."],
    ["WAAP", "Encerrou a loja virtual, mas o portal continua ativo."],
    ["WAAP", "Encerrou a loja virtual mas o portal continua em operação."],
  ] as const)(
    "%s confirma a superfície que segue ativa: %s",
    (product, claim) => {
      expect(status(product, [fact(claim)]).status).toBe("CONFIRMED");
    },
  );

  it.each([
    ["WAAP", "Encerrou o marketplace e as APIs seguem ativas."],
    ["WAAP", "Encerrou o e-commerce e a API do e-commerce segue ativa."],
    ["WAAP", "Encerrou o portal e a API do portal segue ativa."],
    ["API Security", "Encerrou o marketplace e as APIs."],
    ["API Security", "Encerrou o marketplace e as APIs não seguem ativas."],
    ["API Security", "Encerrou o marketplace e as APIs seguem suspensas."],
    [
      "API Security",
      "Encerrou o marketplace e as APIs seguem ativas até março.",
    ],
    ["API Security", "Encerrou a API e a API ainda está em produção."],
    ["API Security", "Encerrou a API e as APIs seguem ativas."],
    ["WAAP", "Encerrou o e-commerce e o ecommerce segue ativo."],
    ["WAAP", "Encerrou a aplicação web e as aplicações web seguem ativas."],
    [
      "API Security",
      "Encerrou o marketplace e a API segue ativa apenas até março.",
    ],
    [
      "API Security",
      "Encerrou o marketplace e as APIs continuam ativas, mas serão desligadas em março.",
    ],
    [
      "API Security",
      "Encerrou o marketplace e a API segue ativa por mais 30 dias.",
    ],
    [
      "API Security",
      "Vai lançar o portal e a API está disponível apenas em sandbox.",
    ],
    [
      "API Security",
      "Vai lançar o portal e a API está disponível a partir de março.",
    ],
    ["API Security", "Encerrou o marketplace e a API do parceiro segue ativa."],
    [
      "API Security",
      "A concorrente encerrou o marketplace e as APIs seguem ativas.",
    ],
    ["API Security", "Encerrou o marketplace e a API talvez continue ativa."],
    ["WAAP", "Vai lançar o marketplace e o portal está no ar em janeiro."],
    ["WAAP", "Encerrou o marketplace e o portal da concorrente segue ativo."],
    ["WAAP", "Encerrou a API e a API de checkout segue ativa."],
  ] as const)("%s não confirma: %s", (product, claim) => {
    expect(status(product, [fact(claim)]).status).toBe("PENDING_QUALIFICATION");
  });
});

describe("dado de outra empresa, região ou ambiente de teste (#4)", () => {
  const users = fact("A companhia tem 1.200 usuários internos.", {
    sourceUrl: "https://www.exemplo.com.br/usuarios",
  });

  it.each([
    "A rival tem 1.400 funcionários.",
    "A rival tem 5.000 funcionários.",
    "A concorrente Beta Foods emprega 5.000 funcionários.",
    "Comprou a rival Beta, que tem 5.000 funcionários.",
    "Os 5.000 funcionários da concorrente entraram em greve.",
    "The competitor has 1,400 employees.",
    "Em São Paulo, tem 1.400 funcionários.",
    "Em Minas Gerais, a empresa tem 1.500 funcionários.",
    "A empresa tem 1.400 funcionários em São Paulo.",
  ])("Workforce Protector fica pendente: %s", (claim) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it.each([
    ["Em São Paulo, tem 1.501 funcionários.", "CONFIRMED"],
    ["Com sede em São Paulo, tem 1.400 funcionários.", "INSUFFICIENT"],
    ["No Brasil, tem 1.400 funcionários.", "INSUFFICIENT"],
    ["Na Acme, são 1.400 funcionários.", "INSUFFICIENT"],
    ["Superou a rival e tem 1.400 funcionários.", "INSUFFICIENT"],
    ["Maior que a concorrente, tem 1.400 funcionários.", "INSUFFICIENT"],
    ["A Acme, parceira da Beta, tem 5.000 funcionários.", "CONFIRMED"],
  ])("o total da empresa continua decidindo: %s", (claim, expected) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      expected,
    );
  });

  it("dado da rival não conflita com o da empresa e explica o motivo", () => {
    const rival = fact("A rival tem 1.400 funcionários.");
    expect(
      status("Workforce Protector", [
        rival,
        fact("A empresa tem 5.000 funcionários."),
        users,
      ]).status,
    ).toBe("CONFIRMED");
    expect(extractMetricObservations([rival])[0]).toMatchObject({
      decisive: false,
      ignoredReason: expect.stringMatching(/outra empresa/),
    });
  });

  it.each([
    ["A rival opera 80 servidores físicos.", "PENDING_QUALIFICATION"],
    [
      "A rival tem 900 funcionários e 80 servidores físicos.",
      "PENDING_QUALIFICATION",
    ],
    ["Opera 49 servidores físicos em Curitiba.", "PENDING_QUALIFICATION"],
    ["Opera 50 servidores físicos em Curitiba.", "CONFIRMED"],
  ])("Guardicore: %s", (claim, expected) => {
    expect(status("Guardicore", [fact(claim)]).status).toBe(expected);
  });

  it.each([
    ["API Security", "A API do parceiro segue ativa."],
    ["API Security", "Consome as APIs dos fornecedores."],
    ["API Security", "The partner's API is live."],
    ["API Security", "A API está disponível apenas em sandbox."],
    ["API Security", "As APIs estão em homologação."],
    [
      "API Security",
      "Publicou APIs, disponíveis somente em ambiente de testes.",
    ],
    ["API Security", "The API is only available in sandbox."],
    ["WAAP", "O e-commerce da concorrente cresceu 20%."],
    ["WAAP", "A concorrente opera e-commerce, portal e marketplace."],
  ] as const)("%s não confirma: %s", (product, claim) => {
    expect(status(product, [fact(claim)]).status).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    ["API Security", "Publica APIs para parceiros."],
    ["API Security", "Oferece API de parceiros com 300 integrações."],
    ["API Security", "A API está disponível em sandbox e produção."],
    ["API Security", "Tem API em produção e consome a API do parceiro."],
    ["WAAP", "O portal do fornecedor recebe 2 mil acessos por dia."],
    ["WAAP", "A concorrente tem portal, mas a empresa opera e-commerce."],
    ["WAAP", "Enquanto a rival tem lojas, a Acme opera e-commerce."],
  ] as const)("%s mantém superfície própria: %s", (product, claim) => {
    expect(status(product, [fact(claim)]).status).toBe("CONFIRMED");
  });

  // Achados da revisão independente.
  it.each([
    ["A fornecedora Acme tem 1.400 funcionários.", "INSUFFICIENT"],
    ["Depois de comprar a rival tem 1.400 funcionários.", "INSUFFICIENT"],
    [
      "Após incorporar a concorrente Beta tem 1.400 funcionários.",
      "INSUFFICIENT",
    ],
    ["São 1.400 funcionários na Bahia Mineração.", "INSUFFICIENT"],
    ["No Natal, tem 1.400 funcionários.", "INSUFFICIENT"],
    ["Tem 1.400 funcionários em São Paulo, sua única sede.", "INSUFFICIENT"],
    [
      "A rival tem 5.000 funcionários, mas a empresa tem 1.400 funcionários.",
      "INSUFFICIENT",
    ],
    ["A rival tem hoje 5.000 funcionários.", "PENDING_QUALIFICATION"],
    ["A rival conta hoje com 5.000 funcionários.", "PENDING_QUALIFICATION"],
  ])("sujeito e local corretos: %s", (claim, expected) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      expected,
    );
  });

  it.each([
    ["Usa 80 servidores físicos do fornecedor Dell.", "CONFIRMED"],
    ["Usa 30 servidores físicos do fornecedor Dell.", "INSUFFICIENT"],
    ["80 servidores físicos da rival pararam.", "PENDING_QUALIFICATION"],
  ])("fabricante não é dono do servidor: %s", (claim, expected) => {
    expect(status("Guardicore", [fact(claim)]).status).toBe(expected);
  });

  it.each([
    ["API Security", "Encerrou a API da rival e a API própria."],
    ["API Security", "Desativou a API do fornecedor e a API própria."],
    ["API Security", "Vai lançar a API do parceiro e a API própria."],
    [
      "API Security",
      "Will launch the API only in sandbox and the developer portal.",
    ],
    ["WAAP", "Encerrou o e-commerce da rival e o marketplace."],
    ["API Security", "Usa a API de um parceiro."],
    ["API Security", "A API ainda está em homologação."],
    ["API Security", "A API só está disponível em sandbox."],
    ["API Security", "A API está em sandbox e ainda não foi para produção."],
  ] as const)("%s continua sem confirmar: %s", (product, claim) => {
    expect(status(product, [fact(claim)]).status).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    ["WAAP", "O parceiro vende no marketplace da empresa."],
    ["API Security", "O parceiro tem acesso à API da empresa."],
    ["API Security", "The partner has access to the company's API."],
    ["WAAP", "A rival tem lojas físicas, mas a Acme opera e-commerce."],
    ["WAAP", "The competitor has stores, but Acme operates e-commerce."],
    ["WAAP", "A rival tem lojas, mas o e-commerce da empresa cresce."],
    ["API Security", "Após comprar a rival oferece API pública aos lojistas."],
    ["API Security", "A fornecedora Acme oferece API de integração."],
    ["API Security", "A API está em sandbox e também em produção."],
    ["API Security", "A API está em testes de carga em produção."],
    ["WAAP", "O marketplace está em teste de estresse para a Black Friday."],
  ] as const)("%s continua confirmando: %s", (product, claim) => {
    expect(status(product, [fact(claim)]).status).toBe("CONFIRMED");
  });

  // Achados do Codex no PR #25.
  it.each([
    "The competitor's workforce is 5,000 employees.",
    "The rival’s 5,000 employees went on strike.",
    "O quadro da rival é de 5.000 funcionários.",
  ])("quadro da concorrente em forma possessiva: %s", (claim) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it("quadro próprio em forma possessiva continua decidindo", () => {
    const claim = "The company's workforce is 5,000 employees.";
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      "CONFIRMED",
    );
  });

  it.each([
    ["A API está exposta apenas em sandbox.", "PENDING_QUALIFICATION"],
    [
      "As APIs estão publicadas somente em homologação.",
      "PENDING_QUALIFICATION",
    ],
    ["The API is exposed only in staging.", "PENDING_QUALIFICATION"],
    ["A API está exposta em sandbox e em produção.", "CONFIRMED"],
  ])("API exposta só em teste: %s", (claim, expected) => {
    expect(status("API Security", [fact(claim)]).status).toBe(expected);
  });
});

describe("concorrentes no plural, cidades e API em homologação (#4)", () => {
  const users = fact("A companhia tem 1.200 usuários internos.", {
    sourceUrl: "https://www.exemplo.com.br/usuarios",
  });

  it.each([
    ["As concorrentes têm 5.000 funcionários.", "PENDING_QUALIFICATION"],
    ["Os concorrentes têm 1.400 funcionários.", "PENDING_QUALIFICATION"],
    ["Concorrentes têm 5.000 funcionários.", "PENDING_QUALIFICATION"],
    [
      "As rivais Beta e Gama empregam 5.000 funcionários.",
      "PENDING_QUALIFICATION",
    ],
    [
      "As principais concorrentes possuem 5.000 funcionários.",
      "PENDING_QUALIFICATION",
    ],
    ["Os fornecedores têm 5.000 funcionários.", "PENDING_QUALIFICATION"],
    [
      "5.000 funcionários de concorrentes entraram em greve.",
      "PENDING_QUALIFICATION",
    ],
    ["Its competitors employ 5,000 employees.", "PENDING_QUALIFICATION"],
    [
      "The competitors' 5,000 employees went on strike.",
      "PENDING_QUALIFICATION",
    ],
    ["Superou concorrentes e tem 1.400 funcionários.", "INSUFFICIENT"],
    ["Maior que as concorrentes, tem 1.400 funcionários.", "INSUFFICIENT"],
    ["Após comprar as rivais tem 5.000 funcionários.", "CONFIRMED"],
  ])("concorrentes no plural: %s", (claim, expected) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      expected,
    );
  });

  it.each([
    ["Tem 1.400 funcionários em Santos.", "PENDING_QUALIFICATION"],
    ["Tem 1.400 funcionários em Sorocaba.", "PENDING_QUALIFICATION"],
    ["Tem 1.400 funcionários em SP.", "PENDING_QUALIFICATION"],
    ["Em SP, tem 1.400 funcionários.", "PENDING_QUALIFICATION"],
    ["Em Natal, tem 1.400 funcionários.", "PENDING_QUALIFICATION"],
    [
      "Em Santos (SP), a empresa tem 1.400 funcionários.",
      "PENDING_QUALIFICATION",
    ],
    [
      "Tem 1.400 funcionários em Pindamonhangaba (SP).",
      "PENDING_QUALIFICATION",
    ],
    ["Tem 1.400 funcionários em Itu/SP.", "PENDING_QUALIFICATION"],
    ["Tem 1.501 funcionários em Santos.", "CONFIRMED"],
    ["Tem 1.400 funcionários em Santos, sua única sede.", "INSUFFICIENT"],
    ["Com sede em Santos (SP), tem 1.400 funcionários.", "INSUFFICIENT"],
    ["São 1.400 funcionários na Santos Brasil.", "INSUFFICIENT"],
    ["No Natal, tem 1.400 funcionários.", "INSUFFICIENT"],
    ["Tem 1.400 funcionários em TI e vendas.", "INSUFFICIENT"],
    ["Tem 1.400 funcionários em regime CLT.", "INSUFFICIENT"],
  ])("número de uma cidade só vale como mínimo: %s", (claim, expected) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      expected,
    );
  });

  it.each([
    ["API Security", "A API de pagamentos está em homologação."],
    ["API Security", "A API de pagamentos da empresa está em homologação."],
    ["API Security", "As APIs de Open Finance estão em sandbox."],
    ["API Security", "A API para parceiros está disponível apenas em sandbox."],
    ["API Security", "Concorrentes oferecem APIs públicas."],
    ["API Security", "Competitors' APIs are public."],
    ["WAAP", "O portal do cliente está em homologação."],
    ["WAAP", "O portal de APIs está em homologação."],
    ["WAAP", "As concorrentes têm e-commerce e APIs."],
    ["WAAP", "Monitora o e-commerce de concorrentes."],
  ] as const)("%s não confirma: %s", (product, claim) => {
    expect(status(product, [fact(claim)]).status).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    ["API Security", "A API de pagamentos está em produção."],
    ["API Security", "A API de pagamentos está em sandbox e em produção."],
    [
      "API Security",
      "A API de pagamentos cresceu e o portal está em homologação.",
    ],
    [
      "API Security",
      "Publica APIs para bancos e o portal está em homologação.",
    ],
    ["WAAP", "Opera e-commerce e as APIs de crédito estão em homologação."],
    ["WAAP", "O portal do cliente está em testes A/B."],
    ["WAAP", "Superou concorrentes e lançou e-commerce."],
    ["WAAP", "Concorrentes compram no marketplace da empresa."],
    ["WAAP", "Os concorrentes operam lojas, mas a empresa opera e-commerce."],
  ] as const)("%s mantém superfície própria: %s", (product, claim) => {
    expect(status(product, [fact(claim)]).status).toBe("CONFIRMED");
  });

  // Achados da revisão independente.
  it.each([
    ["Tem 1.400 funcionários em Santos (SP), sua única sede.", "INSUFFICIENT"],
    ["Tem 1.400 funcionários em Santos/SP, sua única sede.", "INSUFFICIENT"],
    [
      "Tem 1.400 funcionários em Campinas (SP), sua única sede.",
      "INSUFFICIENT",
    ],
    [
      "Tem 1.400 funcionários em Extrema, MG, sua única unidade.",
      "INSUFFICIENT",
    ],
    [
      "Tem 1.400 funcionários em São Bernardo do Campo, sua única sede.",
      "INSUFFICIENT",
    ],
    ["Tem 1.400 funcionários em Vendas, PR e jurídico.", "INSUFFICIENT"],
    ["Tem 1.400 funcionários em Marketing/PR.", "INSUFFICIENT"],
    [
      "Depois de superar rivais e concorrentes tem 1.400 funcionários.",
      "INSUFFICIENT",
    ],
    ["Tem 1.400 funcionários diretos em Santos.", "PENDING_QUALIFICATION"],
    [
      "Seus concorrentes diretos têm 5.000 funcionários.",
      "PENDING_QUALIFICATION",
    ],
    ["Todas as concorrentes têm 5.000 funcionários.", "PENDING_QUALIFICATION"],
    ["Our competitors have 5,000 employees.", "PENDING_QUALIFICATION"],
  ])("sede única, siglas ambíguas e sujeito: %s", (claim, expected) => {
    expect(status("Workforce Protector", [fact(claim), users]).status).toBe(
      expected,
    );
  });

  it("total da sede única conflita com outra fonte em vez de sumir", () => {
    expect(
      status("Workforce Protector", [
        fact("Tem 1.400 funcionários em Santos (SP), sua única sede."),
        fact("A empresa tem 5.000 funcionários."),
        users,
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
    expect(
      status("Guardicore", [
        fact("Opera 40 VMs em MS-SQL."),
        fact("A empresa opera 80 VMs."),
      ]).status,
    ).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    [
      "API Security",
      "Tem API de pagamentos em homologação.",
      "PENDING_QUALIFICATION",
    ],
    [
      "API Security",
      "A API de pagamentos continua em homologação.",
      "PENDING_QUALIFICATION",
    ],
    [
      "API Security",
      "Oferece API para bancos cuja nova versão está em homologação.",
      "CONFIRMED",
    ],
    ["WAAP", "Opera portal de vendas cujo app está em testes.", "CONFIRMED"],
  ] as const)("%s em homologação: %s", (product, claim, expected) => {
    expect(status(product, [fact(claim)]).status).toBe(expected);
  });

  // Achado do Codex no PR #27.
  it.each([
    [
      "A API para bancos e parceiros está em homologação.",
      "PENDING_QUALIFICATION",
    ],
    [
      "A API de pagamentos e cobranças está em homologação.",
      "PENDING_QUALIFICATION",
    ],
    [
      "A API para bancos, lojistas e parceiros está em sandbox.",
      "PENDING_QUALIFICATION",
    ],
    ["The API for banks and partners is in staging.", "PENDING_QUALIFICATION"],
    [
      "A API para bancos e parceiros está em sandbox e em produção.",
      "CONFIRMED",
    ],
    ["Publica APIs para bancos e portal está em homologação.", "CONFIRMED"],
    [
      "As APIs para fintechs estão no ar, com ambiente em sandbox.",
      "CONFIRMED",
    ],
    [
      "A API de integração com bancos está em homologação.",
      "PENDING_QUALIFICATION",
    ],
    ["Publica APIs para bancos, o app está em homologação.", "CONFIRMED"],
  ])("complemento em lista: %s", (claim, expected) => {
    expect(status("API Security", [fact(claim)]).status).toBe(expected);
  });
});
