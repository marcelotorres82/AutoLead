import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "@/lib/env";
import { GroqAiProvider, groqCandidateModels } from "@/lib/providers/groq";

const originalKey = env.GROQ_API_KEY;
const originalModel = env.GROQ_MODEL;

afterEach(() => {
  env.GROQ_API_KEY = originalKey;
  env.GROQ_MODEL = originalModel;
  vi.unstubAllGlobals();
});

const company = {
  name: "Empresa Teste",
  tradeName: "Empresa Teste",
  domain: "empresa.test",
  vertical: "Business Services",
  subsegment: "Agências de publicidade e marketing",
  coreBusiness:
    "Prestação de serviços de publicidade, criação e marketing para empresas.",
  classificationReason:
    "A descrição institucional apresenta publicidade e marketing como atividade principal.",
  classificationSourceUrl: "https://example.com/fonte",
  operatesInBrazil: true,
  brazilOperationEvidence:
    "A empresa mantém operação comercial ativa em São Paulo, Brasil.",
  brazilOperationSourceUrl: "https://example.com/fonte",
  city: "São Paulo",
  state: "SP",
  country: "Brasil",
  size: "Média",
  employees: "100-499",
  linkedinUrl: "https://www.linkedin.com/company/empresa-teste",
  criteriaMatch: "compatible",
  criteriaReason: "O porte informado está dentro do limite solicitado.",
  criteriaConfidence: 85,
  description: "Empresa brasileira com operação digital documentada.",
  solution: "API Security",
  apiScore: 70,
  waapScore: 60,
  guardicoreScore: 40,
  breakdown: {
    verticalFit: 15,
    sizeComplexity: 10,
    digitalPresence: 15,
    transactionalChannels: 10,
    recentSignals: 10,
    solutionFit: 8,
    evidenceQuality: 4,
  },
  recommendation: "Validar os canais digitais e iniciar contato consultivo.",
  evidence: [
    {
      kind: "fact",
      content: "Operação digital identificada em fonte pública.",
      sourceUrl: "https://example.com/fonte",
    },
  ],
  titles: ["CTO"],
  navigatorQuery: "Empresa Teste CTO Brasil",
  tags: ["digital"],
};

function chatResponse(content: unknown, status = 200) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(content) } }],
    }),
    { status },
  );
}

const results = Array.from({ length: 20 }, (_, index) => ({
  title: `Fonte ${index}`,
  url: `https://example.com/${index}`,
  content: "Conteúdo público ".repeat(100),
}));

describe("Groq", () => {
  it("sem chave não chama a API", async () => {
    env.GROQ_API_KEY = undefined;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(new GroqAiProvider().analyzeBatch(results)).rejects.toThrow(
      "GROQ_API_KEY não configurada",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("analisa empresas em modo JSON com lote reduzido", async () => {
    env.GROQ_API_KEY = "test-key";
    const fetchMock = vi
      .fn()
      .mockResolvedValue(chatResponse({ companies: [company] }));
    vi.stubGlobal("fetch", fetchMock);

    const analyzed = await new GroqAiProvider().analyzeBatch(
      results,
      "empresas com até 500 funcionários",
    );

    expect(analyzed).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init.headers.Authorization).toBe("Bearer test-key");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("openai/gpt-oss-120b");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.reasoning_effort).toBe("low");
    const sources = JSON.parse(
      body.messages[1].content.split("Analise estas fontes públicas:\n")[1],
    );
    expect(sources).toHaveLength(12);
    expect(sources[0].content.length).toBeLessThanOrEqual(600);
    expect(body.messages[1].content).toContain(
      "empresas com até 500 funcionários",
    );
  });

  it("passa para o próximo modelo quando o limite gratuito responde 429", async () => {
    env.GROQ_API_KEY = "test-key";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429 }))
      .mockResolvedValueOnce(chatResponse({ companies: [company] }));
    vi.stubGlobal("fetch", fetchMock);

    const analyzed = await new GroqAiProvider().analyzeBatch(results);

    expect(analyzed).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(second.model).toBe("llama-3.3-70b-versatile");
    expect(second).not.toHaveProperty("reasoning_effort");
  });

  it("reúne os erros quando todos os modelos falham", async () => {
    env.GROQ_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() =>
        Promise.resolve(new Response("{}", { status: 503 })),
      ),
    );
    await expect(new GroqAiProvider().analyzeBatch(results)).rejects.toThrow(
      /gpt-oss-120b\) retornou 503.*llama-3.3-70b-versatile\) retornou 503/,
    );
  });

  it("usa o modelo configurado primeiro, sem repetir", () => {
    expect(groqCandidateModels("llama-3.3-70b-versatile")).toEqual([
      "llama-3.3-70b-versatile",
      "openai/gpt-oss-120b",
    ]);
  });
});
