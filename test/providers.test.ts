import { describe, expect, it, vi } from "vitest";
import { lookupArxivById } from "../src/lib/providers/arxiv";
import { decodeXmlEntities, fetchWithRetry, ProviderFetchError } from "../src/lib/providers/common";
import { lookupCrossrefByDoi } from "../src/lib/providers/crossref";
import { lookupOpenAlexByDoi } from "../src/lib/providers/openalex";
import { lookupOpenLibraryByIsbn } from "../src/lib/providers/openlibrary";
import { lookupPubMedById } from "../src/lib/providers/pubmed";

describe("citation providers", () => {
  it("fixes empty is-retracted-by array false positive and parses Crossref metadata & updated-by", async () => {
    const cleanFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: {
            DOI: "10.1000/clean",
            type: "journal-article",
            title: ["Clean Study"],
            author: [{ given: "Ada", family: "Lovelace" }],
            issued: { "date-parts": [[2022]] },
            "container-title": ["Computing"],
            volume: "10",
            issue: "2",
            page: "15-30",
            publisher: "ACM",
            "is-retracted-by": [],
          },
        }),
        { status: 200 }
      )
    );
    const clean = await lookupCrossrefByDoi("10.1000/clean", cleanFetch as typeof fetch);
    expect(clean?.retracted).toBe(false);
    expect(clean?.volume).toBe("10");
    expect(clean?.issue).toBe("2");
    expect(clean?.pages).toBe("15-30");
    expect(clean?.publisher).toBe("ACM");
    expect(clean?.sourceType).toBe("journal");

    const eocFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: {
            DOI: "10.1000/eoc",
            title: ["Concerned Study"],
            "updated-by": [{ type: "expression_of_concern", label: "Expression of concern" }],
          },
        }),
        { status: 200 }
      )
    );
    const eoc = await lookupCrossrefByDoi("10.1000/eoc", eocFetch as typeof fetch);
    expect(eoc?.retracted).toBe(false);
    expect(eoc?.warnings?.some((w) => w.code === "expression_of_concern")).toBe(true);
  });

  it("extracts OpenAlex biblio and canonical DOI URL", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          title: "Neural Networks",
          publication_year: 2021,
          doi: "https://doi.org/10.1000/nn",
          type: "article",
          biblio: { volume: "4", issue: "1", first_page: "10", last_page: "25" },
          ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/12345678" },
          authorships: [{ author: { display_name: "Grace Hopper" } }],
          is_retracted: false,
        }),
        { status: 200 }
      )
    );
    const hit = await lookupOpenAlexByDoi("10.1000/nn", mockFetch as typeof fetch);
    expect(hit?.doi).toBe("10.1000/nn");
    expect(hit?.url).toBe("https://doi.org/10.1000/nn");
    expect(hit?.volume).toBe("4");
    expect(hit?.issue).toBe("1");
    expect(hit?.pages).toBe("10-25");
    expect(hit?.pmid).toBe("12345678");
  });

  it("detects PubMed expression of concern and extracts volume/issue/pages", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          result: {
            "555": {
              uid: "555",
              title: "Clinical Trial.",
              authors: [{ name: "Smith J" }],
              pubdate: "2020 Jan",
              fulljournalname: "Med Journal",
              volume: "12",
              issue: "3",
              pages: "100-110",
              pubtype: ["Journal Article", "Expression of Concern"],
            },
          },
        }),
        { status: 200 }
      )
    );
    const hit = await lookupPubMedById("555", mockFetch as typeof fetch);
    expect(hit?.volume).toBe("12");
    expect(hit?.issue).toBe("3");
    expect(hit?.pages).toBe("100-110");
    expect(hit?.warnings?.some((w) => w.code === "expression_of_concern")).toBe(true);
  });

  it("handles arXiv withdrawn papers, hex XML entities, and tag boundaries", async () => {
    expect(decodeXmlEntities("caf&#xe9; &amp; &#65;")).toBe("café & A");
    const mockFetch = vi.fn(async () =>
      new Response(
        `<feed><entry>
          <id>http://arxiv.org/abs/2301.12345v2</id>
          <title>Caf&#xe9; Optimization</title>
          <published>2023-01-10T00:00:00Z</published>
          <author><name>Alice Example</name></author>
          <arxiv:comment>Withdrawn by authors due to error</arxiv:comment>
          <arxiv:journal_ref>J. Test 2023</arxiv:journal_ref>
        </entry></feed>`,
        { status: 200 }
      )
    );
    const hit = await lookupArxivById("2301.12345", mockFetch as typeof fetch);
    expect(hit?.title).toBe("Café Optimization");
    expect(hit?.retracted).toBe(true);
    expect(hit?.warnings?.some((w) => w.code === "withdrawn")).toBe(true);
  });

  it("looks up books by ISBN via Open Library", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          "ISBN:9780134685991": {
            title: "Effective Java",
            authors: [{ name: "Joshua Bloch" }],
            publish_date: "2018",
            publishers: [{ name: "Addison-Wesley" }],
            identifiers: { isbn_13: ["9780134685991"] },
          },
        }),
        { status: 200 }
      )
    );
    const hit = await lookupOpenLibraryByIsbn("978-0-13-468599-1", mockFetch as typeof fetch);
    expect(hit?.provider).toBe("openlibrary");
    expect(hit?.sourceType).toBe("book");
    expect(hit?.title).toBe("Effective Java");
    expect(hit?.publisher).toBe("Addison-Wesley");
    expect(hit?.year).toBe(2018);
  });

  it("retries once on 429 honoring Retry-After and throws ProviderFetchError on persistent failure", async () => {
    let calls = 0;
    const retryOk = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return new Response("slow down", { status: 429, headers: { "Retry-After": "0" } });
      }
      return new Response("{}", { status: 200 });
    });
    const res = await fetchWithRetry("https://example.org/api", retryOk as typeof fetch);
    expect(res.status).toBe(200);
    expect(retryOk).toHaveBeenCalledTimes(2);

    const alwaysFail = vi.fn(
      async () => new Response("down", { status: 503, headers: { "Retry-After": "0" } })
    );
    await expect(
      fetchWithRetry("https://example.org/down", alwaysFail as typeof fetch)
    ).rejects.toBeInstanceOf(ProviderFetchError);
  });

  it("rejects zero, invalid-checksum, repeated, and sequential ISBNs with 0 fetches and accepts trailing X", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          "ISBN:020161622X": {
            title: "The Pragmatic Programmer",
            subtitle: "From Journeyman to Master",
            authors: [{ name: "Andrew Hunt" }],
            publish_date: "1999",
          },
        }),
        { status: 200 }
      )
    );

    const invalidIsbns = [
      "978-0-00-000000-0",
      "0-000-00000-0",
      "978-1-23456-789-7",
      "1234567890",
      "978-0262035619",
      "1111111111",
      "978-111111111-6",
    ];
    for (const bad of invalidIsbns) {
      const hit = await lookupOpenLibraryByIsbn(bad, mockFetch as typeof fetch);
      expect(hit).toBeNull();
    }
    expect(mockFetch).toHaveBeenCalledTimes(0);

    const validX = await lookupOpenLibraryByIsbn("0-201-61622-X", mockFetch as typeof fetch);
    expect(validX?.title).toBe("The Pragmatic Programmer: From Journeyman to Master");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("merges OpenLibrary subtitle without duplicating an existing subtitle", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("9780262039246")) {
        return new Response(
          JSON.stringify({
            "ISBN:9780262039246": {
              title: "Reinforcement Learning",
              subtitle: "An Introduction",
              authors: [{ name: "Richard S. Sutton" }],
              publish_date: "2018",
            },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          "ISBN:9780262033848": {
            title: "Introduction to Algorithms: Third Edition",
            subtitle: "Third Edition",
            authors: [{ name: "Thomas H. Cormen" }],
            publish_date: "2009",
          },
        }),
        { status: 200 }
      );
    });

    const sutton = await lookupOpenLibraryByIsbn("978-0262039246", mockFetch as typeof fetch);
    expect(sutton?.title).toBe("Reinforcement Learning: An Introduction");

    const clrs = await lookupOpenLibraryByIsbn("978-0262033848", mockFetch as typeof fetch);
    expect(clrs?.title).toBe("Introduction to Algorithms: Third Edition");
  });

  it("uses rows=5, Object.hasOwn for Crossref relations, and exposes optional ranking metadata", async () => {
    const { searchCrossref } = await import("../src/lib/providers/crossref");
    const mockFetch = vi.fn(async (_input: string | URL | Request) =>
      new Response(
        JSON.stringify({
          message: {
            items: [
              {
                DOI: "10.65215/example",
                type: "posted-content",
                title: ["Attention Is All You Need"],
                issued: { "date-parts": [[2025]] },
                relation: Object.assign(Object.create({ "is-retracted-by": [{ id: "proto" }] }), {
                  "is-version-of": [{ id: "10.48550/arXiv.1706.03762" }],
                }),
                "is-referenced-by-count": 42,
              },
            ],
          },
        }),
        { status: 200 }
      )
    );

    const hits = await searchCrossref("Attention is all you need", mockFetch as typeof fetch);
    expect(String(mockFetch.mock.calls[0][0])).toContain("rows=5");
    expect(hits[0].retracted).toBe(false);
    expect(hits[0].isPostedContent).toBe(true);
    expect(hits[0].isVersionOf).toBe(true);
    expect(hits[0].citationCount).toBe(42);
  });

  it("appends optional OpenAlex api_key query param and requests PubMed retmax=5", async () => {
    const { searchOpenAlex } = await import("../src/lib/providers/openalex");
    const { searchPubMed } = await import("../src/lib/providers/pubmed");
    const seenUrls: string[] = [];
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes("openalex.org")) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ esearchresult: { idlist: [] } }), { status: 200 });
    });

    await searchOpenAlex("Deep learning", mockFetch as typeof fetch, { apiKey: "test-key-123" });
    await lookupOpenAlexByDoi("10.1000/test", mockFetch as typeof fetch);
    await searchPubMed("Wakefield study", mockFetch as typeof fetch);

    expect(seenUrls[0]).toContain("api_key=test-key-123");
    expect(seenUrls[1]).not.toContain("api_key=");
    expect(seenUrls[2]).toContain("retmax=5");
  });

  it("uses normalized author filter, max_results=5, and keyword fallback on arXiv", async () => {
    const { searchArxiv } = await import("../src/lib/providers/arxiv");
    const seenUrls: string[] = [];
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes("all:%22generative%20adversarial%22")) {
        return new Response(
          `<feed><entry>
            <id>http://arxiv.org/abs/1406.2661v1</id>
            <title>Generative Adversarial Networks</title>
            <published>2014-06-10T00:00:00Z</published>
            <author><name>Ian J. Goodfellow</name></author>
          </entry></feed>`,
          { status: 200 }
        );
      }
      return new Response("<feed></feed>", { status: 200 });
    });

    const gan = await searchArxiv("Generative adversarial nets", mockFetch as typeof fetch, {
      authors: "Goodfellow, I., Bengio, Y.",
    });
    expect(seenUrls[0]).toContain("max_results=5");
    expect(seenUrls[0]).toContain("au:goodfellow");
    expect(seenUrls[1]).toContain("all:%22generative%20adversarial%22+AND+au:goodfellow");
    expect(gan[0]?.arxivId).toBe("1406.2661");

    // Generic 2-word title must NOT issue a keyword fallback
    seenUrls.length = 0;
    await searchArxiv("Deep learning", mockFetch as typeof fetch, {
      authors: "Schön, J.",
    });
    expect(seenUrls).toHaveLength(1);
    expect(seenUrls[0]).toContain("au:schon");
  });

  it("skips retries on 429 when skipRetryOn429 is set and classifies budget exhaustion", async () => {
    const { SubrequestBudget } = await import("../src/lib/providers/common");
    const rateLimitedFetch = vi.fn(async () => new Response("rate limit", { status: 429 }));
    await expect(
      fetchWithRetry("https://example.org/rl", rateLimitedFetch as typeof fetch, {
        skipRetryOn429: true,
      })
    ).rejects.toMatchObject({ status: 429, code: "rate_limited" });
    expect(rateLimitedFetch).toHaveBeenCalledTimes(1);

    const exhaustedBudget = new SubrequestBudget(0);
    await expect(
      fetchWithRetry("https://example.org/exhausted", rateLimitedFetch as typeof fetch, {
        budget: exhaustedBudget,
      })
    ).rejects.toMatchObject({ code: "budget_exhausted" });
    expect(rateLimitedFetch).toHaveBeenCalledTimes(1);
  });

  it("blocks SSRF URLs and verifies accessible HTML/PDF pages safely", async () => {
    const { isSafePublicHttpUrl, verifyWebUrl } = await import("../src/lib/providers/webUrl");
    for (const bad of [
      "http://localhost/admin",
      "http://127.0.0.1:8080",
      "http://10.0.0.1",
      "http://172.16.0.1",
      "http://192.168.1.1",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/",
      "http://[fe80::1]/",
      "http://user:pass@example.com/",
      "file:///etc/passwd",
      "http://service.internal/",
      "http://printer.local/",
    ]) {
      expect(isSafePublicHttpUrl(bad).safe, `Expected blocked: ${bad}`).toBe(false);
    }
    expect(isSafePublicHttpUrl("https://soltech.com/blogs/blog/basil").safe).toBe(true);

    const parsedWeb = {
      position: 0,
      rawText: "Soltech. (n.d.). Basil. https://soltech.com/blogs/blog/basil",
      sourceType: "web" as const,
      title: "Basil",
      authors: "Soltech",
      year: null,
      venue: "Soltech",
      volume: null,
      issue: null,
      pages: null,
      publisher: null,
      edition: null,
      isbn: null,
      url: "https://soltech.com/blogs/blog/basil",
      accessDate: null,
      doi: null,
      arxivId: null,
      pmid: null,
    };

    const htmlFetch = vi.fn(async () =>
      new Response(
        '<html><head><title>How to Grow Basil | Soltech</title><meta name="citation_doi" content="10.1234/basil.1"></head><body>ok</body></html>',
        { status: 200, headers: { "content-type": "text/html" } }
      )
    );
    const okHtml = await verifyWebUrl(parsedWeb.url, parsedWeb, htmlFetch as typeof fetch);
    expect(okHtml.accessible).toBe(true);
    expect(okHtml.discoveredDoi).toBe("10.1234/basil.1");
    expect(okHtml.candidate?.title).toBe("How to Grow Basil | Soltech");

    const soft404Fetch = vi.fn(async () =>
      new Response("<html><head><title>404 - Page Not Found</title></head></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      })
    );
    const badSoft = await verifyWebUrl(parsedWeb.url, parsedWeb, soft404Fetch as typeof fetch);
    expect(badSoft.accessible).toBe(false);

    const methods: string[] = [];
    const pdfFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method || "GET");
      if (init?.method === "HEAD") return new Response("", { status: 405 });
      return new Response("%PDF-1.4", { status: 200, headers: { "content-type": "application/pdf" } });
    });
    const okPdf = await verifyWebUrl("https://example.org/doc.pdf", parsedWeb, pdfFetch as typeof fetch);
    expect(okPdf.accessible).toBe(true);
    expect(methods).toEqual(["HEAD", "GET"]);
  });

  it("parses CSL-JSON content negotiation, DOAJ, OpenAIRE, and Crossref /journals matches", async () => {
    const { checkJournalExistsInCrossref, lookupDoiViaContentNegotiation } = await import(
      "../src/lib/providers/crossref"
    );
    const { searchDoaj } = await import("../src/lib/providers/doaj");
    const { searchOpenAire } = await import("../src/lib/providers/openaire");

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("https://doi.org/")) {
        return new Response(
          JSON.stringify({
            DOI: "10.1016/j.indcrop.2018.05.073",
            title: "Effects of LED light on basil",
            author: [{ given: "F.", family: "Stagnari" }],
            issued: { "date-parts": [[2018]] },
            "container-title": "Industrial Crops and Products",
            volume: "122",
            page: "277-289",
          }),
          { status: 200 }
        );
      }
      if (url.includes("doaj.org/api/search/articles/")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "ebeb021417d74c2eb996ed3f07e74e37",
                bibjson: {
                  title: "Effect of LED lighting on basil",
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
      if (url.includes("api.openaire.eu/graph/v2/researchProducts")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                mainTitle: "Effect of LED lighting on basil",
                authors: [{ fullName: "Mirela Ardelean" }],
                publicationDate: "2018-03-01",
                container: { name: "Food and Environment Safety" },
                instances: [{ urls: ["https://doaj.org/article/ebeb021417d74c2eb996ed3f07e74e37"] }],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("api.crossref.org/journals")) {
        return new Response(
          JSON.stringify({
            message: {
              items: [
                { title: "Asian Journal of Chemistry", ISSN: ["0970-7077"], publisher: "Asian Publication" },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });

    const csl = await lookupDoiViaContentNegotiation("10.1016/j.indcrop.2018.05.073", mockFetch as typeof fetch);
    expect(csl?.volume).toBe("122");
    expect(csl?.pages).toBe("277-289");

    const doaj = await searchDoaj("Effect of LED lighting on basil", mockFetch as typeof fetch);
    expect(doaj[0]?.url).toBe("http://www.fia.usv.ro/article/561");
    expect(doaj[0]?.pages).toBe("66-73");

    const oaire = await searchOpenAire("Effect of LED lighting on basil", mockFetch as typeof fetch);
    expect(oaire[0]?.url).toBe("https://doaj.org/article/ebeb021417d74c2eb996ed3f07e74e37");

    const jMatch = await checkJournalExistsInCrossref("Asian Journal of Chemistry", mockFetch as typeof fetch);
    expect(jMatch?.issn).toBe("0970-7077");
  });
});
