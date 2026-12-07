import { describe, expect, it } from "vitest";
import {
  formatTelegramCompanies,
  telegramWebhookUrl,
} from "@/lib/providers/telegram";

describe("provider do Telegram", () => {
  it("monta o webhook usando a origem HTTPS configurada", () => {
    expect(telegramWebhookUrl("https://radar.example.com/")).toBe(
      "https://radar.example.com/api/telegram/webhook",
    );
  });

  it("recusa webhook sem HTTPS", () => {
    expect(() => telegramWebhookUrl("http://localhost:3000")).toThrow(
      "exige uma URL HTTPS",
    );
  });

  it("formata mensagem rica com ICP, opportunity, confidence, subvertical e próximo passo", () => {
    const [msg] = formatTelegramCompanies(
      [
        {
          id: "abc-123",
          name: "Varejo Brasil S.A.",
          vertical: "Retail",
          subsegment: "Varejo e e-commerce",
          score: 80,
          purchaseFitScore: 74,
          opportunityScore: 81,
          confidenceScore: 84,
          solution: "WAAP",
          recommendation: "E-commerce com alto tráfego e expansão digital.",
          discoveredAt: "2026-12-06",
        },
      ],
      "Radar Elegível",
    );
    expect(msg).toContain("Varejo Brasil S.A.");
    expect(msg).toContain("Retail / Varejo e e-commerce");
    expect(msg).toContain("ICP 74");
    expect(msg).toContain("Opp 81");
    expect(msg).toContain("Conf 84");
    expect(msg).toContain("Próximo passo:");
  });
});
