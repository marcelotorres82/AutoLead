import "server-only";

import { env, llmModelFor } from "@/lib/env";
import { GeminiAiProvider } from "@/lib/providers/gemini";
import { GroqAiProvider } from "@/lib/providers/groq";
import type {
  AiProvider,
  CompanyInventoryItem,
  SearchResult,
} from "@/lib/providers/types";
import type { LeadResearchContext } from "@/lib/lead-domain";

export type ConfiguredAiProvider = {
  key: "gemini" | "groq";
  provider: AiProvider;
  model: string;
};

/** Provedores de IA com chave, em ordem de preferência: Gemini, depois Groq. */
export function configuredAiProviders(): ConfiguredAiProvider[] {
  const providers: ConfiguredAiProvider[] = [];
  if (env.GEMINI_API_KEY)
    providers.push({
      key: "gemini",
      provider: new GeminiAiProvider(),
      model: llmModelFor("gemini", env.GEMINI_MODEL),
    });
  if (env.GROQ_API_KEY)
    providers.push({
      key: "groq",
      provider: new GroqAiProvider(),
      model: env.GROQ_MODEL,
    });
  return providers;
}

export function hasAiProvider() {
  return configuredAiProviders().length > 0;
}

/**
 * Usa o primeiro provedor que responder. Se o Gemini falhar (por exemplo, com
 * 503 nas manhãs), a mesma chamada segue para o Groq.
 */
export class FallbackAiProvider implements AiProvider {
  readonly name: string;

  constructor(private readonly providers: AiProvider[]) {
    if (providers.length === 0)
      throw new Error("Nenhum provedor de IA configurado (GEMINI_API_KEY ou GROQ_API_KEY)");
    this.name = providers.map((p) => p.name).join(">");
  }

  private async firstSuccessful<T>(
    call: (provider: AiProvider) => Promise<T>,
  ): Promise<T> {
    const errors: string[] = [];
    for (const provider of this.providers) {
      try {
        return await call(provider);
      } catch (error) {
        errors.push(
          `${provider.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    throw new Error(`Todos os provedores de IA falharam: ${errors.join(" | ")}`);
  }

  analyzeBatch(
    results: SearchResult[],
    criteria?: string,
    inventory?: CompanyInventoryItem[],
  ) {
    return this.firstSuccessful((p) =>
      p.analyzeBatch(results, criteria, inventory),
    );
  }

  analyzeLeads(
    results: SearchResult[],
    context: LeadResearchContext,
    existing: Array<{ name: string; profileUrl: string | null }>,
  ) {
    return this.firstSuccessful((p) =>
      p.analyzeLeads(results, context, existing),
    );
  }
}

export function fallbackAiProvider() {
  return new FallbackAiProvider(configuredAiProviders().map((p) => p.provider));
}
