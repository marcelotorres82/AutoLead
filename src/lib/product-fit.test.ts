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
