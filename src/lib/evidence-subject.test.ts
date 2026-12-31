import { describe, expect, it } from "vitest";
import type { EvidenceRecord } from "@/lib/evidence-intelligence";
import type { CompanyIdentity } from "@/lib/evidence-subject";
import { evaluateProductFit, type AkamaiProduct } from "@/lib/product-fit";
import { productFitForCompany } from "@/lib/company-product-fit";

const ACME: CompanyIdentity = {
  names: ["Acme Logística S.A.", "Acme"],
  domain: "acme.com.br",
};

function fact(claim: string, sourceUrl?: string): EvidenceRecord {
  return {
    type: "other",
    statementKind: "FACT",
    claim,
    sourceUrl:
      sourceUrl ??
      `https://jornal.exemplo.com.br/${encodeURIComponent(claim).slice(0, 60)}`,
    collectedAt: "2026-12-12T10:00:00.000Z",
    confidence: 90,
    sourceQuality: 90,
    freshnessScore: 90,
    verified: true,
    relevantSolutions: [],
  };
}

const USERS = fact("A companhia tem 1.200 usuários internos.");

function status(
  product: AkamaiProduct,
  claims: Array<string | EvidenceRecord>,
  company: CompanyIdentity | undefined = ACME,
) {
  const evidence = claims.map((c) => (typeof c === "string" ? fact(c) : c));
  return evaluateProductFit({ evidence, icpScore: 62, company }).products[
    product
  ].status;
}

describe("número atribuído a outra empresa pelo nome (#4)", () => {
  it.each([
    "A Beta tem 5.000 funcionários.",
    "Beta tem 5.000 funcionários.",
    "Beta Logística tem 5.000 funcionários.",
    "A varejista Beta emprega mais de 5.000 funcionários.",
    "A Beta, maior do setor, tem 5.000 funcionários.",
    "A Beta conta com um quadro de 5.000 funcionários.",
    "A Beta faturou R$ 2,5 bilhões e tem 5.000 funcionários.",
    "Com 5.000 funcionários, a Beta lidera o setor.",
    "Os 5.000 funcionários da Beta entraram em greve.",
    "A Acme cresceu 10%, enquanto a Beta tem 5.000 funcionários.",
    "Beta has 5,000 employees.",
    "O Banco Beta tem 5.000 funcionários.",
  ])("não confirma: %s", (claim) => {
    expect(status("Workforce Protector", [claim, USERS])).toBe(
      "PENDING_QUALIFICATION",
    );
  });

  it.each([
    "A Acme tem 5.000 funcionários.",
    "Acme tem 5.000 funcionários.",
    "ACME Logística tem 5.000 funcionários.",
    "O Grupo Acme tem 5.000 funcionários.",
    "A Companhia tem 5.000 funcionários.",
    "A empresa tem 5.000 funcionários.",
    "Tem 5.000 funcionários.",
    "Hoje tem 5.000 funcionários.",
    "Cresceu 20% e tem 5.000 funcionários.",
    "Com 5.000 funcionários, a Acme lidera o setor.",
    "Com 5.000 funcionários, a empresa lidera o setor.",
    "Os 5.000 funcionários da Acme entraram em greve.",
    "Depois de comprar a Beta tem 5.000 funcionários.",
    "A Beta cresceu. A Acme tem 5.000 funcionários.",
    "A Beta perdeu espaço e a Acme tem 5.000 funcionários.",
    "A Beta perdeu espaço e a empresa tem 5.000 funcionários.",
  ])("continua confirmando: %s", (claim) => {
    expect(status("Workforce Protector", [claim, USERS])).toBe("CONFIRMED");
  });

  it("valor baixo de outro nome não reprova, mas impede confirmar", () => {
    const low = "A Beta tem 1.400 funcionários.";
    expect(status("Workforce Protector", [low, USERS])).toBe(
      "PENDING_QUALIFICATION",
    );
    expect(
      status("Workforce Protector", [
        low,
        "A Acme tem 5.000 funcionários.",
        USERS,
      ]),
    ).toBe("PENDING_QUALIFICATION");
    expect(
      status("Workforce Protector", ["A Acme tem 1.400 funcionários.", USERS]),
    ).toBe("INSUFFICIENT");
  });

  it.each([
    ["A Beta opera 80 servidores físicos.", "PENDING_QUALIFICATION"],
    ["A Beta tem 90 VMs e 80 servidores físicos.", "PENDING_QUALIFICATION"],
    ["Opera 80 servidores físicos da Dell.", "CONFIRMED"],
    ["A Acme opera 50 servidores físicos.", "CONFIRMED"],
    ["A Acme opera 49 servidores físicos.", "INSUFFICIENT"],
  ])("servidores: %s", (claim, expected) => {
    expect(status("Guardicore", [claim])).toBe(expected);
  });

  it("reconhece sigla, nome colado e domínio", () => {
    const csn = {
      names: ["Companhia Siderúrgica Nacional"],
      domain: "csn.com.br",
    };
    const luiza = {
      names: ["Magazine Luiza S.A."],
      domain: "magazineluiza.com.br",
    };
    const claim = (name: string) => `${name} tem 5.000 funcionários.`;
    for (const [name, company] of [
      ["A CSN", { names: csn.names }],
      ["A CSN", csn],
      ["O MagazineLuiza", luiza],
      ["O Magazine Luiza", luiza],
    ] as const)
      expect(
        status("Workforce Protector", [claim(name), USERS], {
          ...company,
          names: [...company.names],
        }),
      ).toBe("CONFIRMED");
  });

  it("site oficial, nome genérico ou identidade ausente não mudam a regra", () => {
    const claim = "A Beta tem 5.000 funcionários.";
    expect(
      status("Workforce Protector", [
        fact(claim, "https://ri.acme.com.br/perfil"),
        USERS,
      ]),
    ).toBe("CONFIRMED");
    expect(
      status("Workforce Protector", [claim, USERS], { names: ["Grupo Rede"] }),
    ).toBe("CONFIRMED");
    expect(
      evaluateProductFit({ evidence: [fact(claim), USERS], icpScore: 62 })
        .products["Workforce Protector"].status,
    ).toBe("CONFIRMED");
  });

  it("tela e exportação usam o nome gravado da empresa", () => {
    const fit = (name: string) =>
      productFitForCompany({
        name,
        purchaseFitScore: 62,
        hasFinancialEvidence: true,
        evidenceDetails: [
          { ...fact("A Beta opera 80 servidores físicos."), id: "1" },
        ],
      }).products.Guardicore;
    expect(fit("Beta S.A.").status).toBe("CONFIRMED");
    expect(fit("Acme").status).toBe("PENDING_QUALIFICATION");
    expect(fit("Acme").metrics[0]?.ignoredReason).toMatch(/outro nome/);
  });
});

describe("superfície de outra empresa pelo nome (#4)", () => {
  it.each([
    ["WAAP", "A Beta opera e-commerce."],
    ["API Security", "A Beta publica APIs públicas."],
    ["API Security", "Beta oferece APIs para bancos."],
    ["WAAP", "A Beta opera e-commerce, portal e marketplace."],
  ] as const)("%s não confirma: %s", (product, claim) => {
    expect(status(product, [claim])).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    ["WAAP", "A Acme opera e-commerce."],
    ["WAAP", "A Beta vende no marketplace da Acme."],
    ["WAAP", "A Beta vende no marketplace da empresa."],
    ["WAAP", "A Beta tem lojas, mas a Acme opera e-commerce."],
    ["WAAP", "O Portal do Cliente oferece segunda via."],
    ["WAAP", "Lançou e-commerce próprio."],
    ["API Security", "A Companhia publica APIs abertas."],
  ] as const)("%s continua confirmando: %s", (product, claim) => {
    expect(status(product, [claim])).toBe("CONFIRMED");
  });
});

describe("lacunas registradas nos ciclos anteriores (#4)", () => {
  it.each([
    ["Concorrentes como Beta têm 5.000 funcionários.", "PENDING_QUALIFICATION"],
    [
      "Concorrentes como a Beta, Gama e Delta têm 5.000 funcionários.",
      "PENDING_QUALIFICATION",
    ],
    ["Tem 1.400 funcionários na cidade de Santos.", "PENDING_QUALIFICATION"],
    [
      "Tem 1.400 funcionários no município de Pindamonhangaba.",
      "PENDING_QUALIFICATION",
    ],
    ["Tem 1.501 funcionários na cidade de Santos.", "CONFIRMED"],
    [
      "Superou concorrentes como Beta e tem 1.400 funcionários.",
      "INSUFFICIENT",
    ],
  ])("%s", (claim, expected) => {
    expect(status("Workforce Protector", [claim, USERS])).toBe(expected);
  });

  it.each([
    ["A API Pix está em homologação.", "PENDING_QUALIFICATION"],
    [
      "A API está em homologação, com produção prevista para 2027.",
      "PENDING_QUALIFICATION",
    ],
    ["A API Pix está em homologação e em produção.", "CONFIRMED"],
    ["A API Pix está em produção.", "CONFIRMED"],
    ["Publica a API Pix e o portal está em homologação.", "CONFIRMED"],
  ])("%s", (claim, expected) => {
    expect(status("API Security", [claim])).toBe(expected);
  });
});

// Achados da revisão independente, com identidades reais de formato variado.
describe("listas, lugares, tecnologia e cargos não são outra empresa (#4)", () => {
  const WEG: CompanyIdentity = {
    names: ["WEG S.A.", "WEG"],
    domain: "weg.net",
  };

  it.each([
    "Com fábricas em São Paulo, Minas Gerais, Bahia e Ceará, emprega N funcionários.",
    "A WEG, com unidades em São Paulo, Minas Gerais, Bahia e Paraná, tem N funcionários.",
    "Presente no Brasil, Argentina, Chile e Peru, possui N colaboradores.",
    "Controlada por BNDES, Previ, Petros e Funcef, tem N funcionários.",
    "Listada na B3, Novo Mercado, desde 2005, tem N funcionários.",
    "With plants in Brazil, Mexico, China and India, has N employees.",
    "Com operações no Brasil e México tem N funcionários.",
    "A empresa de Campinas tem N funcionários.",
    "A fabricante de Blumenau emprega N funcionários.",
    "Com N funcionários no Brasil, Argentina e Chile, a WEG lidera o setor.",
    "Com N funcionários, João Silva assumiu a presidência da empresa.",
  ])("número próprio continua decidindo: %s", (template) => {
    const run = (n: string) =>
      status(
        "Workforce Protector",
        [template.replace("N ", `${n} `), USERS],
        WEG,
      );
    expect(run("5.000")).toBe("CONFIRMED");
    expect(run("1.400")).toBe("INSUFFICIENT");
  });

  it.each([
    "O ambiente VMware tem N máquinas virtuais.",
    "O cluster Kubernetes tem N servidores virtuais.",
    "Com data centers em São Paulo, Rio de Janeiro, Bahia e Ceará, opera N servidores físicos.",
  ])("servidores próprios continuam decidindo: %s", (template) => {
    const run = (n: string) =>
      status("Guardicore", [template.replace("N ", `${n} `)], WEG);
    expect(run("80")).toBe("CONFIRMED");
    expect(run("40")).toBe("INSUFFICIENT");
  });

  it.each([
    "Na cidade de Franca, a empresa tem 1.400 funcionários, seu quadro total.",
    "Emprega 1.400 funcionários na cidade de Jaraguá do Sul, onde fica sua única fábrica.",
  ])("cidade que cobre a empresa inteira: %s", (claim) => {
    expect(status("Workforce Protector", [claim, USERS], WEG)).toBe(
      "INSUFFICIENT",
    );
  });

  it.each([
    "A concorrente Siemens opera e-commerce e o portal de vendas.",
    "A concorrente Siemens oferece app para celular e o portal do cliente.",
    "A rival Siemens tem loja física e a loja virtual.",
    "A Siemens opera e-commerce e o portal de vendas.",
    "A Siemens S.A. opera e-commerce.",
  ])("superfície de outra empresa não confirma: %s", (claim) => {
    expect(status("WAAP", [claim], WEG)).toBe("PENDING_QUALIFICATION");
  });

  it.each([
    [
      "WAAP",
      "Com lojas em São Paulo, Minas Gerais, Bahia e Ceará, opera e-commerce.",
    ],
    ["WAAP", "O Portal do Fornecedor oferece cadastro online."],
    ["WAAP", "O Portal RI disponibiliza relatórios."],
    ["WAAP", "O CEO Carlos Souza lançou o e-commerce."],
    ["WAAP", "O Internet Banking Empresas oferece Pix e TED."],
    ["API Security", "A API Pix oferece cobrança para lojistas."],
    ["API Security", "O Portal de Desenvolvedores publica APIs de pagamento."],
    ["API Security", "A área de Tecnologia oferece APIs públicas."],
  ] as const)("%s superfície própria: %s", (product, claim) => {
    expect(status(product, [claim], WEG)).toBe("CONFIRMED");
  });

  it.each([
    ["A Siemens S.A. tem 5.000 funcionários.", WEG],
    ["O iFood tem 5.000 funcionários.", WEG],
    ["A 3M tem 5.000 funcionários.", WEG],
    ["Em 2025 a Siemens tem 5.000 funcionários.", WEG],
    ["A Lojas Marisa tem 5.000 funcionários.", { names: ["Lojas Renner"] }],
    ["A São Carlos tem 5.000 funcionários.", { names: ["São Martinho"] }],
  ])("outra empresa não confirma: %s", (claim, company) => {
    expect(status("Workforce Protector", [claim, USERS], company)).toBe(
      "PENDING_QUALIFICATION",
    );
  });
});

// Achado do Codex no PR #29.
describe("frase de outra empresa que cita a pesquisada (#4)", () => {
  it.each([
    [
      "WAAP",
      "A Beta opera e-commerce e usa a API da Acme.",
      "PENDING_QUALIFICATION",
    ],
    [
      "API Security",
      "A Beta opera e-commerce e usa a API da Acme.",
      "CONFIRMED",
    ],
    [
      "WAAP",
      "A Beta opera e-commerce integrado à API da Acme.",
      "PENDING_QUALIFICATION",
    ],
    [
      "WAAP",
      "A Beta tem portal, checkout e contrato com a Acme.",
      "PENDING_QUALIFICATION",
    ],
    [
      "WAAP",
      "Beta operates e-commerce and uses Acme's API.",
      "PENDING_QUALIFICATION",
    ],
    [
      "API Security",
      "Beta operates e-commerce and uses Acme's API.",
      "CONFIRMED",
    ],
    ["WAAP", "A Beta tem lojas e vende no marketplace da Acme.", "CONFIRMED"],
    [
      "WAAP",
      "A Beta tem lojas e vende no marketplace da empresa.",
      "CONFIRMED",
    ],
  ] as const)("%s: %s", (product, claim, expected) => {
    expect(status(product, [claim])).toBe(expected);
  });
});
