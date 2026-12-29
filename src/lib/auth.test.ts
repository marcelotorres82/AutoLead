import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DEMO = ["demo@prospectradar.local", "demo1234"] as const;
const DB = "postgresql://user:pass@db.example.com/app";
const SECRET = "segredo-de-teste-com-mais-de-32-caracteres";

const cleared = [
  "DATABASE_URL",
  "ATLAS_PREVIEW_DATABASE_URL",
  "AUTH_SECRET",
  "ADMIN_EMAIL",
  "ADMIN_PASSWORD",
  "ADMIN_PASSWORD_HASH",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "VERCEL_ENV",
];

/** `demoMode` é calculado no import, então cada ambiente recarrega o módulo. */
async function loadAuth(vars: Record<string, string>) {
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
  vi.resetModules();
  return import("@/lib/auth");
}

beforeEach(() => {
  for (const name of cleared) vi.stubEnv(name, "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const production = { NODE_ENV: "production" };

describe("acesso de demonstração", () => {
  it.each([
    [
      "produção sem senha de administrador",
      { VERCEL_ENV: "production", DATABASE_URL: DB, AUTH_SECRET: SECRET },
    ],
    ["produção sem banco", { VERCEL_ENV: "production", AUTH_SECRET: SECRET }],
    [
      "preview com banco",
      {
        VERCEL_ENV: "preview",
        ATLAS_PREVIEW_DATABASE_URL: DB,
        AUTH_SECRET: SECRET,
      },
    ],
    [
      "hospedagem fora da Vercel com banco",
      { DATABASE_URL: DB, AUTH_SECRET: SECRET },
    ],
  ])("recusa a credencial demo: %s", async (_, vars) => {
    const auth = await loadAuth({ ...production, ...vars });
    expect(await auth.verifyCredentials(...DEMO)).toBe(false);
  });

  it("aceita em desenvolvimento e em preview sem banco", async () => {
    const dev = await loadAuth({ NODE_ENV: "development" });
    expect(await dev.verifyCredentials(...DEMO)).toBe(true);
    const preview = await loadAuth({ ...production, VERCEL_ENV: "preview" });
    expect(await preview.verifyCredentials(...DEMO)).toBe(true);
    expect(preview.authSecretAvailable()).toBe(true);
  });

  it("a senha do administrador continua valendo com banco em produção", async () => {
    const auth = await loadAuth({
      ...production,
      VERCEL_ENV: "production",
      DATABASE_URL: DB,
      AUTH_SECRET: SECRET,
      ADMIN_EMAIL: "admin@example.com",
      ADMIN_PASSWORD: "senha-de-teste-123",
    });
    expect(
      await auth.verifyCredentials("admin@example.com", "senha-de-teste-123"),
    ).toBe(true);
    expect(await auth.verifyCredentials(...DEMO)).toBe(false);
  });
});

describe("segredo de sessão", () => {
  it.each([
    ["produção", { VERCEL_ENV: "production" }],
    ["preview com banco", { VERCEL_ENV: "preview", DATABASE_URL: DB }],
    ["fora da Vercel com banco", { DATABASE_URL: DB }],
  ])("sem AUTH_SECRET não assina nem aceita sessão: %s", async (_, vars) => {
    const dev = await loadAuth({ NODE_ENV: "development" });
    const forged = await dev.createSession("admin@example.com");
    expect(await dev.verifySession(forged)).not.toBeNull();

    const auth = await loadAuth({ ...production, ...vars });
    expect(auth.authSecretAvailable()).toBe(false);
    expect(await auth.verifySession(forged)).toBeNull();
    await expect(auth.createSession("admin@example.com")).rejects.toThrow(
      /AUTH_SECRET/,
    );
  });

  it("com AUTH_SECRET, assina a própria sessão e recusa a de demonstração", async () => {
    const dev = await loadAuth({ NODE_ENV: "development" });
    const forged = await dev.createSession("admin@example.com");
    const auth = await loadAuth({
      ...production,
      DATABASE_URL: DB,
      AUTH_SECRET: SECRET,
    });
    expect(await auth.verifySession(forged)).toBeNull();
    const own = await auth.createSession("admin@example.com");
    expect((await auth.verifySession(own))?.email).toBe("admin@example.com");
  });
});

describe("rotas de login sem AUTH_SECRET", () => {
  it("respondem com o motivo em vez de erro 500", async () => {
    await loadAuth({
      ...production,
      VERCEL_ENV: "preview",
      DATABASE_URL: DB,
      GOOGLE_CLIENT_ID: "client-id",
      GOOGLE_CLIENT_SECRET: "client-secret",
    });
    const login = await import("@/app/api/auth/login/route");
    const response = await login.POST(
      new Request("https://app.example.com/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: DEMO[0], password: DEMO[1] }),
      }),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("AUTH_SECRET");

    const google = await import("@/app/api/auth/google/route");
    const redirect = await google.GET(
      new Request("https://app.example.com/api/auth/google"),
    );
    expect(redirect.headers.get("location")).toBe(
      "https://app.example.com/login?error=auth_secret_missing",
    );
  });
});
