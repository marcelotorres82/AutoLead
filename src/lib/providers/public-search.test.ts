import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePublicSearchHtml, parsePublicSearchRss, PublicWebSearchProvider } from "@/lib/providers/public-search";
import { fetchBrazilCyberHeadlines } from "@/lib/providers/gdelt";
import { fetchPncpRfps, parseCyberIncidentFromSource } from "@/lib/intelligence-events";

describe("Free-only sources", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps matching title, URL and excerpt and discards private URLs", () => {
    const html = '<div class="result"><a class="result__a" href="http://127.0.0.1/admin">Unsafe</a><a class="result__snippet">Wrong</a></div>' +
      '<div class="result"><a href="https://example.com/company" class="result__a">Company</a><a class="result__snippet">Actual excerpt</a></div>';
    expect(parsePublicSearchHtml(html, 5)).toEqual([
      { title: "Company", url: "https://example.com/company", content: "Actual excerpt", provider: "public-search" },
    ]);
  });

  it("parses RSS, including entities, and ignores non-source URLs", () => {
    const xml = '<rss><channel><item><title>Company &amp; Partner</title><link>https://example.org/news</link><description>Public information</description></item><item><title>Private</title><link>http://127.0.0.1</link></item></channel></rss>';
    expect(parsePublicSearchRss(xml, 5)).toMatchObject([
      { title: "Company & Partner", url: "https://example.org/news", content: "Public information", provider: "public-rss" },
    ]);
  });

  it("falls back to RSS with no credential headers or paid provider", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(new Response('<rss><channel><item><title>Empresa</title><link>https://example.org/</link><description>Fonte pública</description></item></channel></rss>'));
    vi.stubGlobal("fetch", mock);
    const items = await new PublicWebSearchProvider().search("empresa");
    expect(items).toHaveLength(1);
    expect(mock.mock.calls.map((call) => new URL(String(call[0])).hostname)).toEqual(["html.duckduckgo.com", "www.bing.com"]);
    for (const call of mock.mock.calls) {
      const headers = new Headers(call[1].headers);
      expect(headers.has("authorization")).toBe(false);
      expect(headers.has("x-api-key")).toBe(false);
    }
  });

  it("does not manufacture results on complete provider failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 503 })));
    await expect(new PublicWebSearchProvider().search("empresa")).rejects.toThrow("Busca gratuita sem fontes");
  });

  it("does not treat an indexed news headline as verified", async () => {
    const mock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ articles: [{
      url: "https://g1.globo.com/noticia", title: "Empresa confirma ataque cibernético por ransomware", seendate: "20261209T123000Z"
    }] })));
    const [article] = await fetchBrazilCyberHeadlines(mock);
    expect(article.publishedAt).toBeUndefined();
    expect(parseCyberIncidentFromSource(article)?.verificationStatus).toBe("UNVERIFIED");
    expect(new URL(String(mock.mock.calls[0][0])).hostname).toBe("api.gdeltproject.org");
  });

  it("distinguishes a successful empty PNCP response from a failed call", async () => {
    const good = vi.fn().mockResolvedValue(new Response(JSON.stringify({data: []})));
    const bad = vi.fn().mockResolvedValue(new Response("", { status: 503 }));
    const noResults = await fetchPncpRfps({fetchImpl: good});
    expect(noResults).toMatchObject({events: [], errors: [], successfulPages: 1});
    const failed = await fetchPncpRfps({fetchImpl: bad});
    expect(failed.successfulPages).toBe(0);
    expect(failed.errors).toHaveLength(1);
  });
});
