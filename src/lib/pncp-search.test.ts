import { describe, expect, it, vi } from "vitest";
import {
  fetchPncpSearchRfps,
  normalizePncpDate,
  parseRfpFromPncpSearchItem,
  type PncpSearchItem,
} from "@/lib/intelligence-events";

const now = new Date("2026-12-11T15:00:00.000Z");

const sesaEs: PncpSearchItem = {
  title: "Edital nº 817/2026",
  description: "Aquisição da solução de segurança Web Application Firewall",
  document_type: "edital",
  numero_controle_pncp: "27080605000196-1-001533/2026",
  orgao_cnpj: "27080605000196",
  orgao_nome: "SECRETARIA DE ESTADO DA SAUDE",
  esfera_nome: "Estadual",
  uf: "ES",
  municipio_nome: "Vitória",
  ano: "2026",
  numero_sequencial: "1533",
  modalidade_licitacao_nome: "Pregão - Eletrônico",
  situacao_nome: "Divulgada no PNCP",
  cancelado: false,
  data_publicacao_pncp: "2026-12-02T12:30:04.556176508",
  data_fim_vigencia: "2026-12-18T08:00",
  valor_total_estimado: 27261359.24,
};

describe("PNCP full-text search (HUNTER)", () => {
  it("reads PNCP's naive timestamps as Brasília time", () => {
    expect(normalizePncpDate("2026-12-18T08:00")).toBe(
      "2026-12-18T11:00:00.000Z",
    );
    expect(normalizePncpDate("2026-12-02T12:30:04.556176508")).toBe(
      "2026-12-02T15:30:04.000Z",
    );
    expect(normalizePncpDate("2026-12-02T12:30:00Z")).toBe(
      "2026-12-02T12:30:00.000Z",
    );
    expect(normalizePncpDate(undefined)).toBeNull();
  });

  it("turns an open WAF notice into an RFP that links to the PNCP page", () => {
    const event = parseRfpFromPncpSearchItem(sesaEs, now);
    expect(event).not.toBeNull();
    expect(event?.organizationName).toBe("SECRETARIA DE ESTADO DA SAUDE");
    expect(event?.sourceUrl).toBe(
      "https://pncp.gov.br/app/editais/27080605000196/2026/1533",
    );
    expect(event?.title).toContain("Web Application Firewall");
  });

  it("drops expired, suspended, cancelled and unrelated notices", () => {
    expect(
      parseRfpFromPncpSearchItem(
        { ...sesaEs, data_fim_vigencia: "2026-12-03T09:00" },
        now,
      ),
    ).toBeNull();
    expect(
      parseRfpFromPncpSearchItem(
        { ...sesaEs, data_fim_vigencia: undefined },
        now,
      ),
    ).toBeNull();
    expect(
      parseRfpFromPncpSearchItem({ ...sesaEs, situacao_nome: "Suspensa" }, now),
    ).toBeNull();
    expect(
      parseRfpFromPncpSearchItem({ ...sesaEs, cancelado: true }, now),
    ).toBeNull();
    expect(
      parseRfpFromPncpSearchItem(
        {
          ...sesaEs,
          description: "Aquisição de gêneros alimentícios (wafer, biscoitos)",
        },
        now,
      ),
    ).toBeNull();
    expect(
      parseRfpFromPncpSearchItem({ ...sesaEs, document_type: "ata" }, now),
    ).toBeNull();
  });

  it("dedupes across queries and keeps going when one query fails", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input.toString());
      expect(url.hostname).toBe("pncp.gov.br");
      if (url.searchParams.get("q") === "DDoS") {
        return new Response("erro", { status: 500 });
      }
      return Response.json({ items: [sesaEs], total: 1 });
    }) as unknown as typeof fetch;

    const result = await fetchPncpSearchRfps({
      queries: [
        '"web application firewall"',
        '"firewall de aplicação"',
        "DDoS",
      ],
      now,
      fetchImpl,
    });
    expect(result.events).toHaveLength(1);
    expect(result.successfulQueries).toBe(2);
    expect(result.errors).toEqual(["Busca PNCP (DDoS): HTTP 500"]);
  });
});
