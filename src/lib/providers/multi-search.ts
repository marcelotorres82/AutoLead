import "server-only";
import { PublicWebSearchProvider } from "@/lib/providers/public-search";
import type { SearchResult, WebSearchProvider } from "@/lib/providers/types";

/** Free-only: never fall back to a metered provider. */
export class MultiSearchProvider implements WebSearchProvider {
  readonly name = "public-web";
  private readonly provider = new PublicWebSearchProvider();

  async search(query: string, limit = 15): Promise<SearchResult[]> {
    return this.provider.search(query, limit);
  }
}
