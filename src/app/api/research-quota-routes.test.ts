import { beforeEach, describe, expect, it, vi } from "vitest";

const enqueueResearch = vi.fn();
const enqueueLeadResearch = vi.fn();
const enqueueCompanyRefresh = vi.fn();

vi.mock("@/db", () => ({
  getDb: vi.fn(),
  isDatabaseConfigured: () => true,
}));
vi.mock("@/lib/auth", () => ({
  getSession: async () => ({ email: "teste@example.com" }),
}));
vi.mock("@/lib/env", () => ({ demoMode: false, env: {} }));
vi.mock("@/lib/security", () => ({ requestOriginValid: () => true }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ allowed: true }),
  getClientIp: () => "127.0.0.1",
}));
vi.mock("@/lib/research", () => ({
  cronAuthorized: () => true,
  runDailyResearch: vi.fn(),
}));
vi.mock("@/lib/lead-repository", () => ({
  getLeadResearchContexts: async (ids: string[]) =>
    ids.map((companyId) => ({ companyId, approved: true })),
}));
vi.mock("@/lib/enqueue-research", () => ({ enqueueResearch }));
vi.mock("@/lib/enqueue-lead-research", () => ({ enqueueLeadResearch }));
vi.mock("@/lib/enqueue-company-refresh", () => ({ enqueueCompanyRefresh }));

const { SearchQuotaExceededError } = await import("@/lib/search-quota");
const manual = await import("@/app/api/research/manual/route");
const daily = await import("@/app/api/cron/daily-research/route");
const leads = await import("@/app/api/leads/research/route");
const refresh = await import("@/app/api/companies/[id]/research/route");

const post = (body: unknown) =>
  new Request("http://localhost/api", {
    method: "POST",
    body: JSON.stringify(body),
  });
const quota = new SearchQuotaExceededError(48, 48, 8);
const ids = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
];

describe("rotas de pesquisa sem quota diária", () => {
  beforeEach(() => {
    for (const mock of [
      enqueueResearch,
      enqueueLeadResearch,
      enqueueCompanyRefresh,
    ])
      mock.mockReset().mockRejectedValue(quota);
  });

  it("respondem 429 com o motivo", async () => {
    const responses = [
      await manual.POST(post({ query: "varejo no Brasil" })),
      await daily.GET(new Request("http://localhost/api")),
      await leads.POST(post({ companyIds: ids })),
      await refresh.POST(post({}), {
        params: Promise.resolve({ id: ids[0] }),
      }),
    ];
    for (const response of responses) {
      expect(response.status).toBe(429);
      expect((await response.json()).error).toContain("48/48");
    }
  });

  it("leads: quota que acaba no meio devolve o que já começou", async () => {
    enqueueLeadResearch.mockResolvedValueOnce({ id: "run-1" });
    const response = await leads.POST(post({ companyIds: ids }));
    expect(response.status).toBe(202);
    expect((await response.json()).runs).toEqual([{ id: "run-1" }]);
  });

  it("falha que não é de quota mantém o status anterior", async () => {
    enqueueResearch.mockRejectedValue(new Error("falha"));
    enqueueLeadResearch.mockRejectedValue(new Error("falha"));
    expect(
      (await manual.POST(post({ query: "varejo no Brasil" }))).status,
    ).toBe(502);
    expect((await daily.GET(new Request("http://localhost/api"))).status).toBe(
      503,
    );
    expect((await leads.POST(post({ companyIds: ids }))).status).toBe(502);
  });
});
