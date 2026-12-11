import { describe, expect, it } from "vitest";
import {
  curatedAccountSchema,
  scoreCuratedAccount,
} from "@/lib/curated-research";

const now = new Date("2026-12-11T15:00:00.000Z");

describe("curated web research", () => {
  it("rejects a claim that is not a literal excerpt of the source", () => {
    const parsed = curatedAccountSchema.safeParse({
      name: "Tribunal Exemplo",
      vertical: "State, Regional and Local",
      subsegment: "Setor público estadual, regional e local",
      sources: [
        {
          url: "https://www.tjex.jus.br/noticias/incidente",
          title: "Comunicado",
          excerpt: "O Tribunal identificou um incidente cibernético.",
          claim: "O Tribunal pagou resgate aos criminosos",
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it("scores with the agents' own rules and treats court sites as official", () => {
    const account = curatedAccountSchema.parse({
      name: "Tribunal Exemplo",
      domain: "tjex.jus.br",
      vertical: "State, Regional and Local",
      subsegment: "Setor público estadual, regional e local",
      sources: [
        {
          url: "https://www.tjex.jus.br/noticias/incidente",
          title: "Comunicado sobre incidente",
          publishedAt: "2026-12-04T16:00:00-03:00",
          excerpt:
            "O Tribunal identificou um ataque cibernético do tipo ransomware que afetou servidores do datacenter.",
          claim:
            "ataque cibernético do tipo ransomware que afetou servidores do datacenter",
        },
        {
          url: "https://www.cnj.jus.br/noticias/tjex",
          title: "CNJ acompanha incidente",
          publishedAt: "2026-12-05T10:00:00-03:00",
          excerpt:
            "O CNJ acompanha o ransomware que atingiu servidores do Tribunal.",
          claim: "ransomware que atingiu servidores do Tribunal",
        },
      ],
    });
    const result = scoreCuratedAccount(account, now);
    expect(result.evidence.every((item) => item.verified)).toBe(true);
    expect(result.evidence[1].sourceQuality).toBe(95);
    expect(result.recommendedSolution).toBe("Guardicore");
    // Two sources are not enough for the evidence gate: the rules stay strict.
    expect(result.qualificationStatus).toBe("NEEDS_RESEARCH");
    expect(result.reasons).toContain("Menos de três evidências");
  });
});
