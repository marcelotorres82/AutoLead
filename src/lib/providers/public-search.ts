import "server-only";

import { assertSafePublicUrl } from "@/lib/security";
import type { SearchResult, WebSearchProvider } from "@/lib/providers/types";

function plainText(value: string): string {
  const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"' , "&apos;": "'", "&#39;": "'", "&#160;": " ", "&nbsp;": " " };
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;|&lt;|&gt;|&quot;|&apos;|&#39;|&#160;|&nbsp;/g, (entity) =>
      entities[entity] ?? entity)
    .replace(/\s+/g, " ").trim();
}

function safeResultUrl(value: string): string | null {
  try {
    let raw = plainText(value);
    if (raw.startsWith("//")) raw = "https:" + raw;
    if (raw.startsWith("/l/")) raw = "https://duckduckgo.com" + raw;
    const parsed = new URL(raw);
    if (parsed.hostname.endsWith("duckduckgo.com") && parsed.pathname.startsWith("/l/")) {
      raw = parsed.searchParams.get("uddg") ?? "";
    }
    const safe = assertSafePublicUrl(raw);
    if (/(^|\.)(duckduckgo\.com|bing\.com)$/.test(safe.hostname)) return null;
    return safe.toString();
  } catch {
    return null;
  }
}

/** Keep title, link and excerpt in the same result; never zip independent lists. */
export function parsePublicSearchHtml(html: string, limit: number): SearchResult[] {
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/(?=<div[^>]*class="[^"]*\bresult\b[^"]*")/i);
  for (const block of blocks) {
    const anchor = block.match(/<a\b(?=[^>]*class="[^"]*\bresult__a\b[^"]*")(?=[^>]*href="([^"]+)")[^>]*>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const url = safeResultUrl(anchor[1]);
    const title = plainText(anchor[2]);
    const snippet = block.match(/<(?:a|div)\b[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    results.push({ title, url, content: plainText(snippet?.[1] ?? "") || title, provider: "public-search" });
    if (results.length >= limit) break;
  }
  return results;
}

export function parsePublicSearchRss(xml: string, limit: number): SearchResult[] {
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const field = (key: string) => item[1].match(new RegExp("<" + key + "\\b[^>]*>([\\s\\S]*?)</" + key + ">", "i"))?.[1] ?? "";
    const title = plainText(field("title"));
    const url = safeResultUrl(field("link"));
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    const date = Date.parse(plainText(field("pubDate")));
    results.push({ title, url, content: plainText(field("description")) || title, publishedAt: Number.isFinite(date) ? new Date(date).toISOString() : undefined, provider: "public-rss" });
    if (results.length >= limit) break;
  }
  return results;
}

export class PublicWebSearchProvider implements WebSearchProvider {
  readonly name = "public-search";

  async search(query: string, limit = 10): Promise<SearchResult[]> {
    const count = Math.min(25, Math.max(1, limit));
    const q = encodeURIComponent(query.slice(0, 500));
    const sources = [
      { name: "DuckDuckGo HTML", url: "https://html.duckduckgo.com/html/?q=" + q, parse: parsePublicSearchHtml },
      { name: "Bing RSS", url: "https://www.bing.com/search?format=rss&setlang=pt-BR&cc=BR&q=" + q, parse: parsePublicSearchRss },
    ];
    const errors: string[] = [];
    for (const source of sources) {
      try {
        const response = await fetch(source.url, {
          headers: { Accept: "application/rss+xml,application/xml,text/html", "Accept-Language": "pt-BR,pt;q=0.9" },
          signal: AbortSignal.timeout(6_000),
          redirect: "error",
          cache: "no-store",
        });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const results = source.parse(await response.text(), count);
        if (results.length) return results;
        errors.push(source.name + ": sem fontes interpretáveis");
      } catch (error) {
        errors.push(source.name + ": " + (error instanceof Error ? error.message : "falha"));
      }
    }
    throw new Error("Busca gratuita sem fontes: " + errors.join("; "));
  }
}
