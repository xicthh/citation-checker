import { describe, expect, it, vi } from "vitest";
import { detectDuplicates, verifyCitations } from "../src/lib/verifier";
import type { LookupCacheEntry, LookupCacheStore, ParsedCitation } from "../src/types";

function createMemoryCache(): LookupCacheStore & {
  size: () => number;
  entries: () => Map<string, { entry: LookupCacheEntry; ttl: number }>;
} {
  const map = new Map<string, { entry: LookupCacheEntry; ttl: number }>();
  return {
    async get(key) {
      return map.get(key)?.entry ?? null;
    },
    async set(key, entry, ttlSeconds) {
      map.set(key, { entry, ttl: ttlSeconds });
    },
    size: () => map.size,
    entries: () => map,
  };
}

const makeParsed = (overrides: Partial<ParsedCitation>): ParsedCitation => ({
  position: 0,
  rawText: "Sample",
  sourceType: "journal",
  title: null,
  authors: null,
  year: null,
  venue: null,
  volume: null,
  issue: null,
  pages: null,
  publisher: null,
  edition: null,
  isbn: null,
  url: null,
  accessDate: null,
  doi: null,
  arxivId: null,
  pmid: null,
  ...overrides,
});

describe("citation verifier routing, caching, enrichment & integrity", () => {
  it("routes DOI, arXiv, PMID, and ISBN to respective providers and caches LookupCacheEntry", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.crossref.org/works/10.1038%2Fnature14539")) {
        return new Response(
          JSON.stringify({
            message: {
              DOI: "10.1038/nature14539",
              title: ["Deep learning"],
              author: [{ given: "Yann", family: "LeCun" }],
              issued: { "date-parts": [[2015]] },
              "container-title": ["Nature"],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("api.openalex.org/works/https://doi.org/10.1038%2Fnature14539")) {
        return new Response(
          JSON.stringify({
            id: "https://openalex.org/W1",
            title: "Deep learning",
            publication_year: 2015,
            is_retracted: false,
          }),
          { status: 200 }
        );
      }
      if (url.includes("export.arxiv.org/api/query?id_list=1706.03762")) {
        return new Response(
          `<feed><entry>
            <id>http://arxiv.org/abs/1706.03762v7</id>
            <title>Attention Is All You Need</title>
            <published>2017-06-12T17:57:34Z</published>
            <author><name>Ashish Vaswani</name></author>
          </entry></feed>`,
          { status: 200, headers: { "Content-Type": "application/atom+xml" } }
        );
      }
      if (url.includes("esummary.fcgi")) {
        return new Response(
          JSON.stringify({
            result: {
              "22745249": {
                uid: "22745249",
                title: "A programmable dual-RNA-guided DNA endonuclease in adaptive bacterial immunity.",
                authors: [{ name: "Jinek M" }],
                pubdate: "2012 Aug 17",
                fulljournalname: "Science",
                pubtype: ["Journal Article"],
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("openlibrary.org/api/books")) {
        return new Response(
          JSON.stringify({
            "ISBN:9780201633610": {
              title: "Design Patterns",
              authors: [{ name: "Erich Gamma" }],
              publish_date: "1994",
              publishers: [{ name: "Addison-Wesley" }],
            },
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });

    const parsed: ParsedCitation[] = [
      makeParsed({
        position: 0,
        rawText: "Deep learning doi:10.1038/nature14539",
        title: "Deep learning",
        authors: "Yann LeCun",
        year: 2015,
        doi: "10.1038/nature14539",
      }),
      makeParsed({
        position: 1,
        rawText: "Attention Is All You Need arXiv:1706.03762",
        title: "Attention Is All You Need",
        authors: "Ashish Vaswani",
        year: 2017,
        arxivId: "1706.03762",
      }),
      makeParsed({
        position: 2,
        rawText: "CRISPR PMID:22745249",
        year: 2012,
        pmid: "22745249",
      }),
      makeParsed({
        position: 3,
        sourceType: "book",
        rawText: "Design Patterns ISBN 9780201633610",
        title: "Design Patterns",
        isbn: "9780201633610",
      }),
    ];

    const cache = createMemoryCache();
    const first = await verifyCitations("run-1", parsed, {
      cache,
      fetchFn: mockFetch as typeof fetch,
    });

    expect(first.map((r) => r.provider)).toEqual(["crossref", "arxiv", "pubmed", "openlibrary"]);
    expect(first.every((r) => r.status === "verified")).toBe(true);
    expect(first.every((r) => r.cached === false)).toBe(true);
    const callCountAfterFirst = mockFetch.mock.calls.length;
    expect(callCountAfterFirst).toBe(5); // Crossref + OpenAlex enrichment + arXiv + PubMed + OpenLibrary
    expect(cache.size()).toBe(4);
    expect([...cache.entries().keys()].every((k) => k.startsWith("v3:"))).toBe(true);

    // Second run hits cache with 0 extra fetches
    const second = await verifyCitations("run-2", parsed, {
      cache,
      fetchFn: mockFetch as typeof fetch,
    });
    expect(second.every((r) => r.cached === true)).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(callCountAfterFirst);

    // forceRefresh bypasses cache
    await verifyCitations("run-3", [parsed[1]], {
      cache,
      forceRefresh: true,
      fetchFn: mockFetch as typeof fetch,
    });
    expect(mockFetch.mock.calls.length).toBeGreaterThan(callCountAfterFirst);
  });

  it("enriches Crossref DOI hit with OpenAlex retraction status", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.crossref.org")) {
        return new Response(
          JSON.stringify({
            message: {
              DOI: "10.1000/ret",
              title: ["Questionable Study"],
              author: [{ given: "Pat", family: "Lee" }],
              issued: { "date-parts": [[2020]] },
              "is-retracted-by": [],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("api.openalex.org")) {
        return new Response(
          JSON.stringify({
            title: "Questionable Study",
            publication_year: 2020,
            is_retracted: true,
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });

    const [res] = await verifyCitations(
      "run-enrich",
      [makeParsed({ title: "Questionable Study", doi: "10.1000/ret", year: 2020 })],
      { providers: ["crossref", "openalex"], fetchFn: mockFetch as typeof fetch }
    );
    expect(res.status).toBe("retracted");
    expect(res.formattedSuggestion).toBeNull();
    expect(res.matchedUrl).toBe("https://doi.org/10.1000/ret");

    // Retracted without an actual working http(s) link must not retain matched metadata
    const cacheNoLink = createMemoryCache();
    await cacheNoLink.set(
      "v3:q:retracted no link|a:|y:2020|crossref",
      {
        provider: "crossref",
        exactIdMatch: false,
        candidate: {
          provider: "crossref",
          sourceType: "journal",
          title: "Retracted No Link",
          authors: ["Pat Lee"],
          year: 2020,
          venue: "Journal",
          volume: null,
          issue: null,
          pages: null,
          publisher: null,
          edition: null,
          isbn: null,
          url: null,
          doi: null,
          arxivId: null,
          pmid: null,
          retracted: true,
        },
      },
      3600
    );
    const [unlinkedRet] = await verifyCitations(
      "run-ret-nolink",
      [makeParsed({ title: "Retracted No Link", year: 2020 })],
      { providers: ["crossref"], cache: cacheNoLink }
    );
    expect(unlinkedRet.status).toBe("retracted");
    expect(unlinkedRet.matchedTitle).toBeNull();
    expect(unlinkedRet.matchedUrl).toBeNull();
    expect(unlinkedRet.provider).toBeNull();
    expect(unlinkedRet.confidence).toBe(0);
  });

  it("does not inflate exactIdMatch from cached search hits and negative-caches cleanly for 1 hour", async () => {
    const cache = createMemoryCache();
    // Seed a search hit (exactIdMatch: false) with a mismatched title
    const keyTitle = "v3:q:unrelated paper|a:|y:2024|crossref";
    await cache.set(
      keyTitle,
      {
        provider: "crossref",
        exactIdMatch: false,
        candidate: {
          provider: "crossref",
          sourceType: "journal",
          title: "Completely Different Article",
          authors: ["Jane Doe"],
          year: 2024,
          venue: "Journal",
          volume: null,
          issue: null,
          pages: null,
          publisher: null,
          edition: null,
          isbn: null,
          url: "https://doi.org/10.1000/diff",
          doi: "10.1000/diff",
          arxivId: null,
          pmid: null,
          retracted: false,
        },
      },
      3600
    );

    const [hit] = await verifyCitations(
      "run-cache-check",
      [makeParsed({ title: "Unrelated Paper", year: 2024 })],
      { providers: ["crossref"], cache }
    );
    expect(hit.cached).toBe(true);
    expect(hit.status).toBe("not_found");
    expect(hit.formattedSuggestion).toBeNull();
    expect(hit.matchedTitle).toBeNull();
    expect(hit.matchedAuthors).toBeNull();
    expect(hit.matchedUrl).toBeNull();
    expect(hit.matchedDoi).toBeNull();
    expect(hit.provider).toBeNull();
    expect(hit.confidence).toBe(0);

    // Negative cache writes 3600s TTL only when no provider errors occurred
    const mockEmpty = vi.fn(async () => new Response(JSON.stringify({ message: { items: [] } }), { status: 200 }));
    await verifyCitations(
      "run-neg",
      [makeParsed({ title: "Nonexistent Ghost Paper 999", year: 2024 })],
      { providers: ["crossref"], cache, fetchFn: mockEmpty as typeof fetch }
    );
    const negEntry = cache.entries().get("v3:q:nonexistent ghost paper 999|a:|y:2024|crossref");
    expect(negEntry?.ttl).toBe(3600);
    expect(negEntry?.entry.candidate).toBeNull();
  });

  it("detects duplicates by DOI and similar title", async () => {
    const mockFetch = vi.fn(async () => new Response("not found", { status: 404 }));
    const results = await verifyCitations(
      "run-dups",
      [
        makeParsed({ position: 0, title: "Edge Reliability Patterns in Distributed Systems", doi: "10.1000/edge1" }),
        makeParsed({ position: 1, title: "Edge Reliability Patterns in Distributed Systems", doi: "10.1000/edge1" }),
        makeParsed({ position: 2, title: "Edge Reliability Patterns in Distributed Systems" }),
      ],
      { providers: ["crossref"], fetchFn: mockFetch as typeof fetch }
    );
    const deduped = detectDuplicates(results);
    expect(deduped[0].duplicateOf).toBeNull();
    expect(deduped[1].duplicateOf).toBe(deduped[0].id);
    expect(deduped[2].duplicateOf).toBe(deduped[0].id);
    expect(deduped[1].warnings.some((w) => w.code === "duplicate")).toBe(true);
  });

  it("falls back from OpenAlex to Crossref for title-only queries", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.openalex.org/works?search=")) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      if (url.includes("api.crossref.org/works?query.bibliographic=")) {
        return new Response(
          JSON.stringify({
            message: {
              items: [
                {
                  DOI: "10.1145/999999",
                  title: ["Reliable Edge Computing Patterns"],
                  author: [{ given: "Ada", family: "Lovelace" }],
                  issued: { "date-parts": [[2024]] },
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });

    const res = await verifyCitations(
      "run-fallback",
      [
        makeParsed({
          rawText: "Reliable Edge Computing Patterns (2024)",
          title: "Reliable Edge Computing Patterns",
          authors: "Ada Lovelace",
          year: 2024,
        }),
      ],
      { providers: ["openalex", "crossref"], fetchFn: mockFetch as typeof fetch }
    );
    expect(res[0].provider).toBe("crossref");
    expect(res[0].status).toBe("verified");
  });

  it("emits outdated, suspicious_venue, and respects SubrequestBudget", async () => {
    const mockFetch = vi.fn(async () => new Response("error", { status: 503 }));
    const [res] = await verifyCitations(
      "run-budget",
      [
        makeParsed({
          title: "Very Old Paper on Something",
          venue: "OMICS International",
          year: 2005,
        }),
      ],
      {
        providers: ["openalex", "crossref"],
        maxExternalSubrequests: 1,
        fetchFn: mockFetch as typeof fetch,
      }
    );
    expect(res.warnings.some((w) => w.code === "outdated")).toBe(true);
    expect(res.warnings.some((w) => w.code === "suspicious_venue")).toBe(true);
    expect(res.warnings.some((w) => w.code === "provider_error")).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("short-circuits invalid bare ISBNs and unmatched bare DOIs without rawText fallback searches", async () => {
    const mockFetch = vi.fn(async (_input: string | URL | Request) => new Response("not found", { status: 404 }));
    const res = await verifyCitations(
      "run-bare-ids",
      [
        makeParsed({ position: 0, rawText: "ISBN 978-0-00-000000-0", isbn: "9780000000000" }),
        makeParsed({ position: 1, rawText: "ISBN 0-000-00000-0", isbn: "0000000000" }),
        makeParsed({ position: 2, rawText: "ISBN 978-1-23456-789-7", isbn: "9781234567897" }),
        makeParsed({
          position: 3,
          rawText: "10.1038/nature99999999",
          title: "10.1038/nature99999999",
          doi: "10.1038/nature99999999",
        }),
      ],
      { fetchFn: mockFetch as typeof fetch }
    );
    expect(res.every((r) => r.status === "not_found" && r.confidence === 0 && r.matchedTitle === null)).toBe(true);
    // 0 fetches for all 3 invalid ISBNs; Crossref + OpenAlex + doi.org CSL-JSON lookups (3 fetches) for the bare fake DOI
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(String(mockFetch.mock.calls[0][0])).not.toContain("query.bibliographic=");
  });

  it("selects retracted Wakefield (1998) over Sabra comment and editors notice without DOI (T020)", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.crossref.org/works?query.bibliographic=")) {
        return new Response(
          JSON.stringify({
            message: {
              items: [
                {
                  DOI: "10.1016/s0140-6736(05)77837-5",
                  type: "journal-article",
                  title: ["Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children"],
                  author: [{ given: "Aderbal", family: "Sabra" }],
                  issued: { "date-parts": [[1998]] },
                  "container-title": ["The Lancet"],
                  volume: "352",
                  page: "234-235",
                },
                {
                  DOI: "10.1016/s0140-6736(10)60175-4",
                  type: "journal-article",
                  title: ["Retraction—Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children"],
                  author: [{ name: "The Editors of The Lancet" }],
                  issued: { "date-parts": [[2010]] },
                  "container-title": ["The Lancet"],
                  volume: "375",
                  page: "445",
                  "updated-by": [{ type: "retraction", label: "Retraction" }],
                },
                {
                  DOI: "10.1016/s0140-6736(97)11096-0",
                  type: "journal-article",
                  title: ["RETRACTED: Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children"],
                  author: [{ given: "AJ", family: "Wakefield" }, { given: "SH", family: "Murch" }],
                  issued: { "date-parts": [[1998]] },
                  "container-title": ["The Lancet"],
                  volume: "351",
                  page: "637-641",
                  "updated-by": [{ type: "retraction", label: "Retraction" }],
                  "is-referenced-by-count": 2061,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });

    const [res] = await verifyCitations(
      "run-wakefield",
      [
        makeParsed({
          rawText:
            "Wakefield, A. J., et al. (1998). Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. The Lancet, 351, 637-641.",
          title:
            "Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children",
          authors: "Wakefield, A. J., et al.",
          year: 1998,
        }),
      ],
      { fetchFn: mockFetch as typeof fetch }
    );
    expect(res.status).toBe("retracted");
    expect(res.matchedDoi).toBe("10.1016/s0140-6736(97)11096-0");
    expect(res.matchedUrl).toBe("https://doi.org/10.1016/s0140-6736(97)11096-0");
    expect(res.formattedSuggestion).toBeNull();
  });

  it("prefers 2017 arXiv over 2025 Crossref posted-content hijack (T001, T079, T072)", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.crossref.org/works?query.bibliographic=")) {
        return new Response(
          JSON.stringify({
            message: {
              items: [
                {
                  DOI: "10.65215/pc26a033",
                  type: "posted-content",
                  title: ["Attention Is All You Need"],
                  author: [{ given: "Ashish", family: "Vaswani" }, { given: "Noam", family: "Shazeer" }],
                  issued: { "date-parts": [[2025]] },
                  relation: { "is-version-of": [{ id: "10.48550/arXiv.1706.03762" }] },
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("export.arxiv.org/api/query")) {
        if (url.includes("au:smith")) {
          return new Response("<feed></feed>", { status: 200 });
        }
        return new Response(
          `<feed><entry>
            <id>http://arxiv.org/abs/1706.03762v7</id>
            <title>Attention Is All You Need</title>
            <published>2017-06-12T17:57:34Z</published>
            <author><name>Ashish Vaswani</name></author>
            <author><name>Noam Shazeer</name></author>
          </entry></feed>`,
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });

    const [t001, t079, t072] = await verifyCitations(
      "run-attention",
      [
        makeParsed({
          position: 0,
          title: "Attention is all you need",
          authors: "Vaswani, A., & Shazeer, N.",
          year: 2017,
          venue: "NeurIPS",
        }),
        makeParsed({
          position: 1,
          title: "Attention is all you need",
          authors: "Vaswani, A., & Fakeguy, Z.",
          year: 2017,
          venue: "NeurIPS",
        }),
        makeParsed({
          position: 2,
          title: "Attention is all you need",
          authors: "Smith, A., & Jones, B.",
          year: 2017,
          venue: "NeurIPS",
        }),
      ],
      { fetchFn: mockFetch as typeof fetch }
    );

    expect(t001.provider).toBe("arxiv");
    expect(t001.matchedYear).toBe(2017);
    expect(t001.status).toBe("verified");

    expect(t079.provider).toBe("arxiv");
    expect(t079.matchedYear).toBe(2017);
    expect(t079.status).toBe("mismatch");
    expect(t079.mismatchNotes).toContain("Fakeguy");

    expect(t072.provider).toBe("arxiv");
    expect(t072.matchedYear).toBe(2017);
    expect(t072.status).toBe("mismatch");
    expect(t072.mismatchNotes).not.toContain("2025");
    expect(t072.confidence).toBeLessThan(1);
  });

  it("matches Goodfellow 2014 GAN via arXiv keyword fallback and keeps LeCun 2013 on Nature 2015", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.crossref.org/works?query.bibliographic=") && url.includes("Generative")) {
        return new Response(
          JSON.stringify({
            message: {
              items: [
                {
                  DOI: "10.1145/3422622",
                  type: "journal-article",
                  title: ["Generative adversarial networks"],
                  author: [{ given: "Ian", family: "Goodfellow" }, { given: "Yoshua", family: "Bengio" }],
                  issued: { "date-parts": [[2020]] },
                  "container-title": ["Communications of the ACM"],
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("export.arxiv.org") && url.includes("all:%22generative%20adversarial%22")) {
        return new Response(
          `<feed><entry>
            <id>http://arxiv.org/abs/1406.2661v1</id>
            <title>Generative Adversarial Networks</title>
            <published>2014-06-10T00:00:00Z</published>
            <author><name>Ian Goodfellow</name></author>
            <author><name>Yoshua Bengio</name></author>
          </entry></feed>`,
          { status: 200 }
        );
      }
      if (url.includes("api.crossref.org/works?query.bibliographic=") && url.includes("Deep")) {
        return new Response(
          JSON.stringify({
            message: {
              items: [
                {
                  DOI: "10.1038/nature14539",
                  type: "journal-article",
                  title: ["Deep learning"],
                  author: [
                    { given: "Yann", family: "LeCun" },
                    { given: "Yoshua", family: "Bengio" },
                    { given: "Geoffrey", family: "Hinton" },
                  ],
                  issued: { "date-parts": [[2015]] },
                  "container-title": ["Nature"],
                  volume: "521",
                  page: "436-444",
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("export.arxiv.org")) {
        return new Response("<feed></feed>", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const [t005, t069] = await verifyCitations(
      "run-canonical",
      [
        makeParsed({
          position: 0,
          title: "Generative adversarial nets",
          authors: "Goodfellow, I., & Bengio, Y.",
          year: 2014,
          venue: "NeurIPS",
        }),
        makeParsed({
          position: 1,
          rawText: "LeCun, Y., Bengio, Y., & Hinton, G. (2013). Deep learning. Nature, 521(7553), 436-444.",
          title: "Deep learning",
          authors: "LeCun, Y., Bengio, Y., & Hinton, G.",
          year: 2013,
          venue: "Nature",
        }),
      ],
      { fetchFn: mockFetch as typeof fetch }
    );

    expect(t005.status).toBe("verified");
    expect(t005.matchedArxivId).toBe("1406.2661");
    expect(t005.matchedYear).toBe(2014);

    expect(t069.status).toBe("mismatch");
    expect(t069.matchedDoi).toBe("10.1038/nature14539");
    expect(t069.mismatchNotes).toContain("Year mismatch");
  });

  it("caps 10-ref fake batch within budget, orders Crossref before keyless OpenAlex, and trips 429 circuit breaker", async () => {
    const calledUrls: string[] = [];
    const fakeBatch = Array.from({ length: 10 }, (_, idx) =>
      makeParsed({
        position: idx,
        title: `Synthetic Unmatched Hypothesis Paper Number ${idx} on Quantum Lattices`,
        authors: `Fakeauthor${idx}, A.`,
        year: 2024,
      })
    );
    const emptyFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes("crossref.org")) {
        return new Response(JSON.stringify({ message: { items: [] } }), { status: 200 });
      }
      if (url.includes("arxiv.org")) {
        return new Response("<feed></feed>", { status: 200 });
      }
      if (url.includes("ncbi.nlm.nih.gov")) {
        return new Response(JSON.stringify({ esearchresult: { idlist: [] } }), { status: 200 });
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    });

    const results = await verifyCitations("run-10-fake", fakeBatch, {
      fetchFn: emptyFetch as typeof fetch,
    });
    expect(calledUrls.length).toBeLessThanOrEqual(42);
    expect(calledUrls[0]).toContain("api.crossref.org");
    expect(
      results.every(
        (r) =>
          r.status === "not_found" &&
          r.confidence === 0 &&
          r.matchedTitle === null &&
          !r.mismatchNotes?.includes("Temporarily unable to reach")
      )
    ).toBe(true);

    // 429 circuit breaker must trip OpenAlex and skip enrichRetractionViaOpenAlex on later DOI hits
    let openAlexCalls = 0;
    const cbFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.openalex.org")) {
        openAlexCalls++;
        return new Response("quota exceeded", { status: 429 });
      }
      if (url.includes("api.crossref.org/works/10.1000%2Fok")) {
        return new Response(
          JSON.stringify({
            message: {
              DOI: "10.1000/ok",
              title: ["Valid Subsequent Study"],
              author: [{ given: "Ada", family: "Lovelace" }],
              issued: { "date-parts": [[2022]] },
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ message: { items: [] } }), { status: 200 });
    });

    const cbRes = await verifyCitations(
      "run-cb",
      [
        makeParsed({ position: 0, title: "First Trigger Citation", year: 2022 }),
        makeParsed({
          position: 1,
          title: "Valid Subsequent Study",
          authors: "Ada Lovelace",
          year: 2022,
          doi: "10.1000/ok",
        }),
      ],
      {
        concurrency: 1,
        openAlexApiKey: "key-to-try-oa-first",
        fetchFn: cbFetch as typeof fetch,
      }
    );
    // Search 429 trips trippedSearchProviders only, so DOI enrichment can still attempt OpenAlex once (2 calls total)
    expect(openAlexCalls).toBe(2);
    expect(cbRes[1].status).toBe("verified");
  });

  it("preserves submitted sourceType for formatting validation (T3-045)", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.crossref.org")) {
        return new Response(
          JSON.stringify({
            message: {
              DOI: "10.1000/bookver",
              type: "book",
              title: ["Deep Learning"],
              author: [{ given: "Yann", family: "LeCun" }],
              issued: { "date-parts": [[2015]] },
            },
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });

    const [res] = await verifyCitations(
      "run-t3-045",
      [
        makeParsed({
          sourceType: "journal",
          rawText: "LeCun, Yann. Deep Learning. Nature, vol. 521, 2015, pp. 436-444.",
          title: "Deep Learning",
          authors: "LeCun, Yann",
          year: 2015,
          doi: "10.1000/bookver",
        }),
      ],
      { citationStyle: "mla", providers: ["crossref"], fetchFn: mockFetch as typeof fetch }
    );
    expect(res.sourceType).toBe("book");
    expect(res.formatStatus).toBe("issues");
    expect(res.formatIssues.some((i) => i.includes("quotation marks"))).toBe(true);
  });

  it("resolves Stagnari DOI via OpenAlex/CSL-JSON after search 429 and never negative-caches incomplete DOI lookups", async () => {
    const cache = createMemoryCache();
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.openalex.org/works?search=")) {
        return new Response("daily_budget", { status: 429 });
      }
      if (url.includes("api.crossref.org/works/10.1016%2Fj.indcrop.2018.05.073")) {
        return new Response("rate limit", { status: 429 });
      }
      if (
        url.includes("api.openalex.org/works/") &&
        (url.includes("10.1016/j.indcrop.2018.05.073") ||
          url.includes("10.1016%2Fj.indcrop.2018.05.073"))
      ) {
        return new Response(
          JSON.stringify({
            id: "https://openalex.org/W123",
            doi: "https://doi.org/10.1016/j.indcrop.2018.05.073",
            title: "Effects of LED light on basil",
            publication_year: 2018,
            authorships: [{ author: { display_name: "Fabio Stagnari" } }],
            primary_location: { source: { display_name: "Industrial Crops and Products" } },
            biblio: { volume: "122", first_page: "277", last_page: "289" },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ message: { items: [] } }), { status: 200 });
    });

    const results = await verifyCitations(
      "run-stagnari",
      [
        makeParsed({ position: 0, title: "Some missing paper", year: 2024 }),
        makeParsed({
          position: 1,
          title: "Effects of LED light on basil",
          authors: "Stagnari, F.",
          year: 2018,
          doi: "10.1016/j.indcrop.2018.05.073",
        }),
      ],
      { concurrency: 1, openAlexApiKey: "k", cache, fetchFn: mockFetch as typeof fetch }
    );
    expect(results[1].status).toBe("verified");
    expect(results[1].provider).toBe("openalex");

    // When all DOI providers fail with 429, do NOT negative-cache the DOI
    const poisonCache = createMemoryCache();
    const failAllFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("crossref") || url.includes("openalex") || url.includes("doi.org")) {
        return new Response("rate limit", { status: 429 });
      }
      return new Response("", { status: 404 });
    });
    const [failed] = await verifyCitations(
      "run-nopoison",
      [makeParsed({ title: "Effects of LED light on basil", doi: "10.1016/j.indcrop.2018.05.073" })],
      { cache: poisonCache, fetchFn: failAllFetch as typeof fetch }
    );
    expect(failed.status).toBe("not_found");
    expect(failed.mismatchNotes).toContain("Temporarily unable to reach");
    expect(poisonCache.size()).toBe(0);
  });

  it("verifies webpages directly without querying academic APIs and fills missing links via DOAJ", async () => {
    const seenUrls: string[] = [];
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes("soltech.com/blogs/blog/basil")) {
        return new Response("<html><head><title>Basil Care | Soltech</title></head></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      if (url.includes("doaj.org/api/search/articles/")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "ebeb021417d74c2eb996ed3f07e74e37",
                bibjson: {
                  title: "Effect of LED lighting on basil seedlings",
                  author: [{ name: "Mirela Ardelean" }],
                  year: "2018",
                  journal: { title: "Food and Environment Safety", volume: "17", number: "1" },
                  start_page: "66",
                  end_page: "73",
                  link: [{ type: "fulltext", url: "http://www.fia.usv.ro/article/561" }],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("api.crossref.org/works?query.bibliographic=")) {
        return new Response(JSON.stringify({ message: { items: [] } }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const [webItem] = await verifyCitations(
      "run-web",
      [
        makeParsed({
          sourceType: "web",
          title: "Basil",
          authors: "Soltech",
          url: "https://soltech.com/blogs/blog/basil",
        }),
      ],
      { fetchFn: mockFetch as typeof fetch }
    );
    expect(webItem.status).toBe("verified");
    expect(webItem.provider).toBe("web");
    expect(seenUrls).toHaveLength(1);

    const [doajItem] = await verifyCitations(
      "run-doaj",
      [
        makeParsed({
          title: "Effect of LED lighting on basil seedlings",
          authors: "Ardelean, M.",
          year: 2018,
          venue: "Food and Environment Safety",
        }),
      ],
      { fetchFn: mockFetch as typeof fetch }
    );
    expect(doajItem.status).toBe("verified");
    expect(doajItem.provider).toBe("doaj");
    expect(doajItem.matchedUrl).toBe("http://www.fia.usv.ro/article/561");
    expect(doajItem.formattedSuggestion).toContain("http://www.fia.usv.ro/article/561");
    expect(doajItem.warnings.some((w) => w.code === "metadata_filled")).toBe(true);
  });

  it("verifies complete linkless journals via serial registry (Option B) and rejects incomplete ones", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.crossref.org/journals")) {
        return new Response(
          JSON.stringify({
            message: {
              items: [
                {
                  title: "Asian Journal of Chemistry",
                  ISSN: ["0970-7077"],
                  publisher: "Asian Publication",
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("api.crossref.org/works?query.bibliographic=")) {
        return new Response(JSON.stringify({ message: { items: [] } }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const [complete, incomplete] = await verifyCitations(
      "run-reg",
      [
        makeParsed({
          position: 0,
          sourceType: "journal",
          rawText:
            "Marwat, S. K., Khan, M. S., & Ghulam, S. (2011). Botanical survey of basil cultivars. Asian Journal of Chemistry, 23(9), 3773-3782.",
          title: "Botanical survey of basil cultivars",
          authors: "Marwat, S. K., Khan, M. S., & Ghulam, S.",
          year: 2011,
          venue: "Asian Journal of Chemistry",
          volume: "23",
          issue: "9",
          pages: "3773-3782",
        }),
        makeParsed({
          position: 1,
          sourceType: "journal",
          title: "Missing volume and pages study",
          authors: "Fake, A.",
          year: 2020,
          venue: "Asian Journal of Chemistry",
          volume: null,
          issue: null,
          pages: null,
        }),
      ],
      { fetchFn: mockFetch as typeof fetch }
    );

    expect(complete.status).toBe("verified");
    expect(complete.provider).toBe("journal_registry");
    expect(complete.matchedTitle).toBeNull();
    expect(complete.formattedSuggestion).toContain("23(9), 3773-3782");
    expect(complete.mismatchNotes).toContain("0970-7077");

    expect(incomplete.status).toBe("not_found");
    expect(incomplete.provider).toBeNull();
  });
});
