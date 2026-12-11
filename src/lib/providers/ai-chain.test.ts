import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "@/lib/env";
import {
  configuredAiProviders,
  FallbackAiProvider,
  hasAiProvider,
} from "@/lib/providers/ai-chain";
import type { AiProvider } from "@/lib/providers/types";

const original = { gemini: env.GEMINI_API_KEY, groq: env.GROQ_API_KEY };

afterEach(() => {
  env.GEMINI_API_KEY = original.gemini;
  env.GROQ_API_KEY = original.groq;
});

function fakeProvider(name: string, impl: () => Promise<unknown[]>): AiProvider {
  return {
    name,
    analyzeBatch: vi.fn(impl) as AiProvider["analyzeBatch"],
    analyzeLeads: vi.fn(impl) as AiProvider["analyzeLeads"],
  };
}

describe("cadeia de provedores de IA", () => {
  it("lista Gemini antes do Groq e só os que têm chave", () => {
    env.GEMINI_API_KEY = undefined;
    env.GROQ_API_KEY = undefined;
    expect(configuredAiProviders()).toEqual([]);
    expect(hasAiProvider()).toBe(false);

    env.GROQ_API_KEY = "groq";
    expect(configuredAiProviders().map((p) => p.key)).toEqual(["groq"]);

    env.GEMINI_API_KEY = "gemini";
    expect(configuredAiProviders().map((p) => p.key)).toEqual([
      "gemini",
      "groq",
    ]);
  });

  it("usa o Groq quando o Gemini falha", async () => {
    const gemini = fakeProvider("gemini", () =>
      Promise.reject(new Error("503")),
    );
    const groq = fakeProvider("groq", () => Promise.resolve([{ ok: true }]));
    const chain = new FallbackAiProvider([gemini, groq]);

    await expect(chain.analyzeBatch([])).resolves.toEqual([{ ok: true }]);
    expect(gemini.analyzeBatch).toHaveBeenCalledTimes(1);
    expect(groq.analyzeBatch).toHaveBeenCalledTimes(1);
    expect(chain.name).toBe("gemini>groq");
  });

  it("não chama o Groq quando o Gemini responde", async () => {
    const gemini = fakeProvider("gemini", () => Promise.resolve([]));
    const groq = fakeProvider("groq", () => Promise.resolve([{ ok: true }]));
    await new FallbackAiProvider([gemini, groq]).analyzeBatch([]);
    expect(groq.analyzeBatch).not.toHaveBeenCalled();
  });

  it("explica quando todos falham ou nenhum está configurado", async () => {
    const failing = fakeProvider("groq", () => Promise.reject(new Error("429")));
    await expect(
      new FallbackAiProvider([failing]).analyzeBatch([]),
    ).rejects.toThrow("Todos os provedores de IA falharam: groq: 429");
    expect(() => new FallbackAiProvider([])).toThrow(/GROQ_API_KEY/);
  });
});
