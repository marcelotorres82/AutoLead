import "server-only";
import { assertSafePublicUrl } from "@/lib/security";
import type { SearchResult } from "@/lib/providers/types";

/** Public news index, no API key. seendate is collection time, not publication time. */
export async function fetchBrazilCyberHeadlines(fetchImpl: typeof fetch = fetch): Promise<SearchResult[]> {
  const query = '("ransomware" OR "cyberattack" OR "data breach" OR "DDoS") sourcecountry:Brazil';
  const url = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
  url.search = new URLSearchParams({query, mode: "ArtList", format: "json", maxrecords: "25", timespan: "7d", sort: "DateDesc"}).toString();
  const response = await fetchImpl(url, {
    headers: {accept: "application/json"}, signal: AbortSignal.timeout(8_000),
    redirect: "error", cache: "no-store",
  });
  if (!response.ok) throw new Error("GDELT HTTP " + response.status);
  const data: unknown = await response.json();
  if (!data || typeof data !== "object" || !("articles" in data) || !Array.isArray(data.articles)) {
    throw new Error("GDELT: resposta sem lista de artigos");
  }
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const article of data.articles) {
    if (typeof article?.url !== "string" || typeof article?.title !== "string") continue;
    try {
      const link = assertSafePublicUrl(article.url).toString();
      const title = article.title.trim().slice(0, 280);
      if (!title || seen.has(link)) continue;
      seen.add(link);
      results.push({title, url: link, content: title, provider: "gdelt-headline"});
    } catch {
      // Discard malformed or unsafe article URLs.
    }
  }
  return results;
}
