import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ demoMode: false, provider: "credentials" }));
const send = vi.hoisted(() => vi.fn());
const register = vi.hoisted(() => vi.fn());

vi.mock("@/lib/env", () => ({
  get demoMode() {
    return state.demoMode;
  },
  env: { TELEGRAM_BOT_TOKEN: "token-de-teste", TELEGRAM_CHAT_ID: "1" },
}));
vi.mock("@/lib/auth", () => ({
  getSession: async () => ({
    email: "teste@example.com",
    provider: state.provider,
  }),
}));
vi.mock("@/lib/security", () => ({ requestOriginValid: () => true }));
vi.mock("@/lib/audit-log", () => ({ recordAuditLog: vi.fn() }));
vi.mock("@/lib/telegram", () => ({ sendDeduplicatedTelegramAlert: send }));
vi.mock("@/lib/providers/telegram", () => ({
  registerTelegramWebhook: register,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));

const { POST } = await import("@/app/api/telegram/test/route");
const { registerTelegramWebhookAction } =
  await import("@/app/(app)/settings/actions");
const post = () =>
  POST(new Request("http://localhost/api/telegram/test", { method: "POST" }));

describe("Telegram real a partir das configurações", () => {
  beforeEach(() => {
    state.demoMode = false;
    state.provider = "credentials";
    send.mockReset().mockResolvedValue({ sent: true });
    register.mockReset().mockResolvedValue(undefined);
  });

  it.each([
    ["sem banco", { demoMode: true, provider: "credentials" }],
    ["sessão de demonstração", { demoMode: false, provider: "demo" }],
  ])("não é acionado: %s", async (_, next) => {
    Object.assign(state, next);
    expect((await post()).status).toBe(403);
    await expect(registerTelegramWebhookAction()).rejects.toThrow(
      "redirect:/settings?telegram=error",
    );
    expect(send).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("segue funcionando para o administrador", async () => {
    expect((await post()).status).toBe(200);
    await expect(registerTelegramWebhookAction()).rejects.toThrow(
      "redirect:/settings?telegram=connected",
    );
    expect(send).toHaveBeenCalledOnce();
    expect(register).toHaveBeenCalledOnce();
  });
});
