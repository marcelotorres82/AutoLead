import "server-only";
import { PublicWebSearchProvider } from "@/lib/providers/public-search";
import type { SearchResult, WebSearchProvider } from "@/lib/providers/types";

/** Legacy compatibility adapter. No paid requests or fabricated results. */
export class PerplexitySearchProvider implements WebSearchProvider {
  readonly name = "public-search";
  async search(query: string, limit = 10): Promise<SearchResult[]> {
    return new PublicWebSearchProvider().search(query, limit);
  }
}
