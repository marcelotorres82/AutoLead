import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXCLUSION_DAYS,
  parseExclusionList,
  resolveExclusionUntil,
} from "@/lib/account-exclusions";

describe("account-exclusions", () => {
  it("lê nomes e domínios, ignora comentários, linhas vazias e repetidos", () => {
    const entries = parseExclusionList(
      "# Clientes evento\nGrupo Madero\n\ncopel.com\nhttps://www.neodent.com.br/\n  grupo   madero \nCash Me\r\n",
    );
    expect(entries).toEqual([
      { raw: "Grupo Madero", kind: "name" },
      { raw: "copel.com", kind: "domain" },
      { raw: "https://www.neodent.com.br/", kind: "domain" },
      { raw: "Cash Me", kind: "name" },
    ]);
  });

  it("usa 180 dias por padrão e valida a data pedida", () => {
    expect(DEFAULT_EXCLUSION_DAYS).toBe(180);
    expect(resolveExclusionUntil(undefined, "2026-12-11")).toBe("2027-06-09");
    expect(resolveExclusionUntil("2027-03-31", "2026-12-11")).toBe("2027-03-31");
    expect(() => resolveExclusionUntil("31/03/2027", "2026-12-11")).toThrow(/AAAA-MM-DD/);
    expect(() => resolveExclusionUntil("2027-02-30", "2026-12-11")).toThrow(/inválida/);
    expect(() => resolveExclusionUntil("2026-12-11", "2026-12-11")).toThrow(/depois de hoje/);
  });
});
