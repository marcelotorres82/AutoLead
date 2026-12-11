import { describe, expect, it } from "vitest";
import {
  buildTriggerSignal,
  classifyTrigger,
  mergeWhyNow,
  rankByTrigger,
  selectBestTrigger,
  TRIGGER_WINDOW_DAYS,
  type TriggerEventInput,
  type TriggerSignal,
} from "@/lib/trigger-signals";

const now = new Date("2026-12-11T15:00:00.000Z");

function event(overrides: Partial<TriggerEventInput> = {}): TriggerEventInput {
  return {
    eventType: "CYBER_INCIDENT",
    verificationStatus: "VERIFIED",
    title: "Tribunal confirma ataque ransomware",
    sourceName: "tjmg.jus.br",
    sourceUrl: "https://www.tjmg.jus.br/noticia",
    publishedAt: "2026-12-04T13:00:00.000Z",
    occurredAt: null,
    deadlineAt: null,
    ...overrides,
  };
}

describe("trigger-signals: gatilho público com data e fonte", () => {
  it("classifica incidente confirmado, alegado, RFP aberta e ignora o resto", () => {
    expect(classifyTrigger(event(), now)).toBe("CONFIRMED_INCIDENT");
    expect(classifyTrigger(event({ verificationStatus: "ALLEGED" }), now)).toBe("ALLEGED_INCIDENT");
    expect(classifyTrigger(event({ verificationStatus: "UNVERIFIED" }), now)).toBeNull();
    expect(
      classifyTrigger(event({ eventType: "RFP", verificationStatus: "OPEN", deadlineAt: "2026-12-20T18:00:00.000Z" }), now),
    ).toBe("OPEN_RFP");
    expect(
      classifyTrigger(event({ eventType: "RFP", verificationStatus: "OPEN", deadlineAt: "2026-12-10T18:00:00.000Z" }), now),
    ).toBeNull();
    expect(classifyTrigger(event({ eventType: "RFP", verificationStatus: "CLOSED" }), now)).toBeNull();
    expect(classifyTrigger(event({ eventType: "RFP", verificationStatus: "EXPIRED" }), now)).toBeNull();
    expect(classifyTrigger(event({ eventType: "BUYING_SIGNAL" }), now)).toBe("BUYING_SIGNAL");
    expect(classifyTrigger(event({ eventType: "BUYING_SIGNAL", verificationStatus: "UNVERIFIED" }), now)).toBeNull();
  });

  it("escreve o porquê agora com data em São Paulo e fonte, e marca o alegado", () => {
    const confirmed = buildTriggerSignal(event({ occurredAt: "2026-10-27T15:00:00.000Z" }), now);
    // occurredAt tem prioridade sobre publishedAt; 45 dias exatos ainda contam.
    expect(confirmed?.whyNow).toBe(
      "Incidente confirmado em 27/10/2026: Tribunal confirma ataque ransomware (fonte: tjmg.jus.br)",
    );
    const alleged = buildTriggerSignal(
      event({ verificationStatus: "ALLEGED", sourceName: "ransomware.live", publishedAt: "2026-12-10T02:00:00.000Z" }),
      now,
    );
    // 02:00 UTC é 23:00 do dia anterior em São Paulo.
    expect(alleged?.whyNow).toBe(
      "Alegado, sem confirmação oficial, em 09/12/2026: Tribunal confirma ataque ransomware (fonte: ransomware.live)",
    );
    const rfp = buildTriggerSignal(
      event({
        eventType: "RFP",
        verificationStatus: "OPEN",
        title: "Contratação de WAF",
        sourceName: "pncp.gov.br",
        deadlineAt: "2026-12-20T13:00:00.000Z",
      }),
      now,
    );
    expect(rfp?.whyNow).toBe(
      "Licitação aberta até 20/12/2026 (publicada em 04/12/2026): Contratação de WAF (fonte: pncp.gov.br)",
    );
  });

  it("respeita a janela de 45 dias, reduz o peso após 14 dias e exige data", () => {
    expect(TRIGGER_WINDOW_DAYS).toBe(45);
    const fresh = buildTriggerSignal(event({ publishedAt: "2026-12-01T15:00:00.000Z" }), now);
    expect(fresh?.ageDays).toBe(10);
    expect(fresh?.boost).toBe(15);
    const older = buildTriggerSignal(event({ publishedAt: "2026-11-11T15:00:00.000Z" }), now);
    expect(older?.ageDays).toBe(30);
    expect(older?.boost).toBe(8);
    expect(buildTriggerSignal(event({ publishedAt: "2026-10-26T14:00:00.000Z" }), now)).toBeNull();
    expect(buildTriggerSignal(event({ publishedAt: null, occurredAt: null }), now)).toBeNull();
    expect(buildTriggerSignal(event({ publishedAt: "2026-12-20T00:00:00.000Z" }), now)).toBeNull();
    expect(buildTriggerSignal(event({ publishedAt: "data inválida" }), now)).toBeNull();
  });

  it("escolhe o gatilho mais forte e, no empate, o mais recente", () => {
    const best = selectBestTrigger(
      [
        event({ verificationStatus: "ALLEGED", publishedAt: "2026-12-10T12:00:00.000Z" }),
        event({ title: "Antigo", publishedAt: "2026-12-01T12:00:00.000Z" }),
        event({ title: "Recente", publishedAt: "2026-12-08T12:00:00.000Z" }),
        event({ verificationStatus: "UNVERIFIED", publishedAt: "2026-12-11T12:00:00.000Z" }),
      ],
      now,
    );
    expect(best?.kind).toBe("CONFIRMED_INCIDENT");
    expect(best?.title).toBe("Recente");
    expect(selectBestTrigger([], now)).toBeNull();
  });

  it("reordena só por pontuação + gatilho, com teto 100, sem remover ninguém", () => {
    const trigger = buildTriggerSignal(event(), now) as TriggerSignal;
    const ranked = rankByTrigger(
      [
        { companyId: "a", opportunityScore: 80, confidenceScore: 90 },
        { companyId: "b", opportunityScore: 70, confidenceScore: 70 },
        { companyId: "c", opportunityScore: 95, confidenceScore: 60 },
      ],
      new Map([["b", trigger], ["c", trigger]]),
    );
    expect(ranked.map((item) => item.companyId)).toEqual(["c", "b", "a"]);
    expect(ranked[0].priorityScore).toBe(100);
    expect(ranked[1].priorityScore).toBe(85);
    expect(ranked[2].trigger).toBeNull();
    expect(ranked[2].priorityScore).toBe(80);
  });

  it("mantém a ordem original no empate total", () => {
    const ranked = rankByTrigger(
      [
        { companyId: "x", opportunityScore: 70, confidenceScore: 70 },
        { companyId: "y", opportunityScore: 70, confidenceScore: 70 },
      ],
      new Map(),
    );
    expect(ranked.map((item) => item.companyId)).toEqual(["x", "y"]);
  });

  it("junta o gatilho ao porquê agora da pesquisa e limita o tamanho", () => {
    const trigger = buildTriggerSignal(event(), now);
    expect(mergeWhyNow(null, null)).toBeUndefined();
    expect(mergeWhyNow(null, "  Expansão de e-commerce ")).toBe("Expansão de e-commerce");
    expect(mergeWhyNow(trigger, "Expansão")).toBe(`${trigger?.whyNow} | Expansão`);
    expect(mergeWhyNow(trigger, "x".repeat(2000))?.length).toBe(600);
  });
});
