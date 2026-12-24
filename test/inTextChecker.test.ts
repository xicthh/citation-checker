import { describe, expect, it } from "vitest";
import { crossCheckManuscript, extractInTextCitations } from "../src/lib/inTextChecker";
import type { CitationResult } from "../src/types";

const makeRef = (overrides: Partial<CitationResult>): CitationResult => ({
  id: "r1",
  runId: "run1",
  position: 0,
  rawText: "",
  sourceType: "journal",
  parsedTitle: "Paper",
  parsedAuthors: "Smith, J.",
  parsedYear: 2020,
  parsedVenue: null,
  parsedIsbn: null,
  parsedUrl: null,
  parsedDoi: null,
  parsedArxivId: null,
  parsedPmid: null,
  status: "verified",
  confidence: 1,
  matchedTitle: "Paper",
  matchedAuthors: "John Smith",
  matchedYear: 2020,
  matchedVenue: "Journal",
  matchedVolume: null,
  matchedIssue: null,
  matchedPages: null,
  matchedPublisher: null,
  matchedEdition: null,
  matchedIsbn: null,
  matchedDoi: null,
  matchedArxivId: null,
  matchedPmid: null,
  matchedUrl: null,
  accessDate: null,
  mismatchNotes: null,
  provider: "crossref",
  cached: false,
  formatStatus: "valid",
  formatIssues: [],
  formattedSuggestion: null,
  warnings: [],
  duplicateOf: null,
  excluded: false,
  ...overrides,
});

describe("in-text citation cross-checker", () => {
  it("extracts parenthetical, narrative, and IEEE numeric citations", () => {
    const apa = extractInTextCitations(
      "Prior work (Smith, 2020; Lee & Tan, 2019, p. 12) and LeCun et al. (2015) showed gains.",
      "apa"
    );
    expect(apa.map((c) => `${c.author}:${c.year}`)).toEqual([
      "Smith:2020",
      "Lee:2019",
      "LeCun:2015",
    ]);

    const ieee = extractInTextCitations("As shown in [1, 3] and extended in [2-4].", "ieee");
    expect(ieee.flatMap((c) => c.numericIndices ?? [])).toEqual([1, 3, 2, 3, 4]);
  });

  it("cross-checks exact hits, near typo matches, missing citations, and uncited refs", () => {
    const refs = [
      makeRef({ id: "c1", position: 0, matchedAuthors: "Yann LeCun", matchedYear: 2015, matchedTitle: "Deep learning" }),
      makeRef({ id: "c2", position: 1, matchedAuthors: "John Smith", matchedYear: 2020, matchedTitle: "Smith Study" }),
      makeRef({ id: "c3", position: 2, matchedAuthors: "Uncited Author", matchedYear: 2018, matchedTitle: "Forgotten Paper" }),
    ];

    const report = crossCheckManuscript(
      "According to LeCun (2015), deep learning works (LeCun, 2015). Also see (Smth, 2020) and (Ghost, 2024).",
      refs,
      "apa"
    );

    expect(report.totalInText).toBe(4);
    const lecun = report.matchedReferences.find((m) => m.citationId === "c1");
    expect(lecun?.count).toBe(2);
    const smith = report.matchedReferences.find((m) => m.citationId === "c2");
    expect(smith?.possibleMatches).toBe(1);
    expect(report.uncitedReferences.map((u) => u.citationId)).toEqual(["c3"]);
    expect(report.missingFromBibliography.some((m) => m.author === "Ghost")).toBe(true);
    expect(report.missingFromBibliography.find((m) => m.author === "Smth")?.possibleMatchTitle).toBe(
      "Smith Study"
    );
  });

  it("cross-checks IEEE numeric references accurately", () => {
    const refs = [
      makeRef({ id: "c1", position: 0, matchedTitle: "First" }),
      makeRef({ id: "c2", position: 1, matchedTitle: "Second" }),
    ];
    const report = crossCheckManuscript("Results [1, 3] confirm earlier findings [1].", refs, "ieee");
    expect(report.matchedReferences.find((m) => m.citationId === "c1")?.count).toBe(2);
    expect(report.uncitedReferences.map((u) => u.citationId)).toEqual(["c2"]);
    expect(report.missingFromBibliography.map((m) => m.raw)).toEqual(["[3]"]);
  });

  it("maps IEEE and AMA numeric indices by referenceNumber rather than raw position (#8)", () => {
    const refs = [
      makeRef({ id: "nf", position: 0, status: "not_found", matchedTitle: null, matchedAuthors: null, matchedYear: null, parsedTitle: "Fake" }),
      makeRef({ id: "rt", position: 1, status: "retracted", matchedTitle: "Retracted" }),
      makeRef({ id: "ex", position: 2, excluded: true, matchedTitle: "Excluded" }),
      makeRef({ id: "c1", position: 3, matchedAuthors: "Yann LeCun", matchedYear: 2015, matchedTitle: "LeCun" }),
      makeRef({ id: "dup", position: 4, duplicateOf: "c1", matchedAuthors: "Yann LeCun", matchedYear: 2015, matchedTitle: "LeCun" }),
      makeRef({ id: "c2", position: 5, matchedAuthors: "Ashish Vaswani", matchedYear: 2017, matchedTitle: "Vaswani" }),
    ];
    const report = crossCheckManuscript("See [1], [2], and [3].", refs, "ieee");
    expect(report.totalInText).toBe(3);
    expect(report.matchedReferences.map((m) => `${m.citationId}:${m.count}`)).toEqual(["c1:1", "c2:1"]);
    expect(report.missingFromBibliography.map((m) => m.raw)).toEqual(["[3]"]);
    expect(report.uncitedReferences).toEqual([]);
  });

  it("excludes retracted, not_found, excluded, and duplicate refs from matching and uncited lists (#9)", () => {
    const refs = [
      makeRef({ id: "ok1", position: 0, matchedAuthors: "Yann LeCun", matchedYear: 2015, matchedTitle: "Deep learning" }),
      makeRef({ id: "dup1", position: 1, duplicateOf: "ok1", matchedAuthors: "Yann LeCun", matchedYear: 2015, matchedTitle: "Deep learning" }),
      makeRef({ id: "rt1", position: 2, status: "retracted", matchedAuthors: "A J Wakefield", matchedYear: 1998, matchedTitle: "Lancet paper" }),
      makeRef({ id: "nf1", position: 3, status: "not_found", matchedAuthors: null, matchedYear: null, parsedAuthors: "Qqqq, A.", parsedYear: 2031, matchedTitle: null, parsedTitle: "Bogus" }),
      makeRef({ id: "ex1", position: 4, excluded: true, matchedAuthors: "Ed Excluded", matchedYear: 2020, matchedTitle: "Excluded paper" }),
    ];
    const report = crossCheckManuscript(
      "Citing (Wakefield, 1998), (Qqqq, 2031), and (Excluded, 2020).",
      refs,
      "apa"
    );
    expect(report.matchedReferences).toEqual([]);
    expect(report.uncitedReferences.map((u) => u.citationId)).toEqual(["ok1"]);
    expect(report.missingFromBibliography).toHaveLength(3);
    expect(report.missingFromBibliography[0]).toMatchObject({
      author: "Wakefield",
      year: 1998,
      possibleMatchTitle: null,
      reason: "retracted",
    });
    expect(report.missingFromBibliography[1]).toMatchObject({
      author: "Qqqq",
      year: 2031,
      possibleMatchTitle: null,
      reason: "unverified",
    });
    expect(report.missingFromBibliography[2]).toMatchObject({
      author: "Excluded",
      year: 2020,
      possibleMatchTitle: null,
      reason: "excluded",
    });
  });

  it("handles Chicago 3-author round-trip, APA 3-author, and 2-author comma citations (#10)", () => {
    const refs = [
      makeRef({
        id: "c1",
        position: 0,
        matchedAuthors: "Yann LeCun; Yoshua Bengio; Geoffrey Hinton",
        matchedYear: 2015,
        matchedTitle: "Deep learning",
      }),
      makeRef({
        id: "c2",
        position: 1,
        matchedAuthors: "J D Watson; F H C Crick",
        matchedYear: 1953,
        matchedTitle: "Molecular structure",
      }),
    ];

    const chi = crossCheckManuscript(
      "As shown (LeCun, Bengio, and Hinton 2015, 436) and by LeCun, Bengio, and Hinton (2015, 436).",
      refs,
      "chicago"
    );
    expect(chi.totalInText).toBe(2);
    expect(chi.matchedReferences.find((m) => m.citationId === "c1")?.count).toBe(2);
    expect(chi.missingFromBibliography).toEqual([]);

    const apa3 = crossCheckManuscript(
      "Work by (LeCun, Bengio, & Hinton, 2015) and (Watson, Crick, 1953) vs prose (Seattle, Washington, 2020).",
      refs,
      "apa"
    );
    expect(apa3.totalInText).toBe(2);
    expect(apa3.matchedReferences.find((m) => m.citationId === "c1")?.count).toBe(1);
    expect(apa3.matchedReferences.find((m) => m.citationId === "c2")?.count).toBe(1);
    expect(apa3.missingFromBibliography).toEqual([]);
  });

  it("supports AMA superscripts and MLA author-page citations without cross-style leakage (#11)", () => {
    const refs = [
      makeRef({ id: "nf", position: 0, status: "not_found", matchedTitle: null, matchedAuthors: null, matchedYear: null }),
      makeRef({ id: "c1", position: 1, matchedAuthors: "Yann LeCun; Yoshua Bengio; Geoffrey Hinton", matchedYear: 2015, matchedTitle: "Deep learning" }),
      makeRef({ id: "c2", position: 2, matchedAuthors: "J D Watson; F H C Crick", matchedYear: 1953, matchedTitle: "DNA" }),
      makeRef({ id: "c3", position: 3, matchedAuthors: null, parsedAuthors: null, matchedYear: 2024, matchedTitle: "Global Energy Outlook Report" }),
    ];

    const ama = crossCheckManuscript(
      "Area 10² m² at 5 cm³ with s⁻¹ and x¹ is powerful.¹ LeCun et al¹(p436) and studies¹⁻² and ¹˒³.",
      refs,
      "ama"
    );
    expect(ama.totalInText).toBe(6);
    expect(ama.matchedReferences.find((m) => m.citationId === "c1")?.count).toBe(4);
    expect(ama.matchedReferences.find((m) => m.citationId === "c2")?.count).toBe(1);
    expect(ama.matchedReferences.find((m) => m.citationId === "c3")?.count).toBe(1);
    expect(ama.missingFromBibliography).toEqual([]);

    const mla = crossCheckManuscript(
      'See (LeCun et al. 438; Watson and Crick 737), LeCun et al. (438), and ("Global Energy Outlook" 42). Ignore (Figure 2), (Table 1), (January 15).',
      refs,
      "mla"
    );
    expect(mla.totalInText).toBe(4);
    expect(mla.matchedReferences.find((m) => m.citationId === "c1")?.count).toBe(2);
    expect(mla.matchedReferences.find((m) => m.citationId === "c2")?.count).toBe(1);
    expect(mla.matchedReferences.find((m) => m.citationId === "c3")?.count).toBe(1);
    expect(mla.missingFromBibliography).toEqual([]);

    // APA must still ignore MLA page-only citations (CC-061)
    expect(extractInTextCitations("As noted (LeCun 438).", "apa")).toEqual([]);
  });

  it("disambiguates year suffixes (2015a/2015b) while preserving single-ref suffix tolerance (#23)", () => {
    const heRefs = [
      makeRef({ id: "he1", position: 0, matchedAuthors: "Kaiming He; Xiangyu Zhang", matchedYear: 2015, matchedTitle: "Alpha Net" }),
      makeRef({ id: "he2", position: 1, matchedAuthors: "Kaiming He; Xiangyu Zhang", matchedYear: 2015, matchedTitle: "Beta Net" }),
    ];
    const ys = crossCheckManuscript("Both (He et al., 2015a) and (He et al., 2015b) apply.", heRefs, "apa");
    expect(ys.totalInText).toBe(2);
    expect(ys.matchedReferences.find((m) => m.citationId === "he1")?.count).toBe(1);
    expect(ys.matchedReferences.find((m) => m.citationId === "he2")?.count).toBe(1);
    expect(ys.uncitedReferences).toEqual([]);

    const bare = crossCheckManuscript("Ambiguous (He et al., 2015).", heRefs, "apa");
    expect(bare.totalInText).toBe(1);
    expect(bare.missingFromBibliography).toHaveLength(1);
    expect(bare.missingFromBibliography[0].possibleMatchTitle).toBeTruthy();

    // CC-032: single ref with no sibling still accepts suffixed cite
    const single = [makeRef({ id: "lc", position: 0, matchedAuthors: "Yann LeCun", matchedYear: 2015, matchedTitle: "Deep learning" })];
    const cc32 = crossCheckManuscript("Single (LeCun et al., 2015a).", single, "apa");
    expect(cc32.matchedReferences.find((m) => m.citationId === "lc")?.count).toBe(1);
    expect(cc32.missingFromBibliography).toEqual([]);
  });

  it("rejects prose false positives and prevents IEEE bracket leakage into APA (#25)", () => {
    const refs = [makeRef({ id: "c1", position: 0, matchedAuthors: "Yann LeCun", matchedYear: 2015, matchedTitle: "Deep learning" })];
    const prose =
      "Ignore (January, 2020), (Copyright, 2020), (see above, 2020), Table (2020), Figure (2020), (In 2020), (Around 2019), (founded in 2015), said (2020), data[1], and [99].";
    const apa = crossCheckManuscript(prose, refs, "apa");
    expect(apa.totalInText).toBe(0);
    expect(apa.missingFromBibliography).toEqual([]);

    const ieeeData = extractInTextCitations("Array data[1] vs cite [1] and [-1].", "ieee");
    expect(ieeeData.flatMap((c) => c.numericIndices ?? [])).toEqual([1]);
  });

  it("extracts see also, comma et al., lowercase et al., long parens, corporate, n.d., particles, and invalid IEEE ranges (#26)", () => {
    const refs = [
      makeRef({ id: "lc", position: 0, matchedAuthors: "Yann LeCun", matchedYear: 2015, matchedTitle: "Deep learning" }),
      makeRef({ id: "who", position: 1, matchedAuthors: "World Health Organization", matchedYear: 2020, matchedTitle: "Global report" }),
      makeRef({ id: "vdw", position: 2, matchedAuthors: "Johannes Diderik van der Waals", matchedYear: 1873, matchedTitle: "Continuity" }),
      makeRef({ id: "nd", position: 3, matchedAuthors: "Jane Undated", matchedYear: null, parsedYear: null, matchedTitle: "Undated Guide" }),
    ];

    const filler = "Alpha, 1999; ".repeat(14); // >160 chars
    const manuscript = [
      "(see also LeCun et al., 2015)",
      "LeCun et al., (2015)",
      "lecun et al. (2015)",
      `(${filler}LeCun, 2015)`,
      "(World Health Organization, 2020)",
      "The World Health Organization (2020)",
      "(van der Waals, 1873)",
      "(Undated, n.d.)",
    ].join(" ");
    const report = crossCheckManuscript(manuscript, refs, "apa");
    expect(report.matchedReferences.find((m) => m.citationId === "lc")?.count).toBe(4);
    expect(report.matchedReferences.find((m) => m.citationId === "who")?.count).toBe(2);
    expect(report.matchedReferences.find((m) => m.citationId === "vdw")?.count).toBe(1);
    expect(report.matchedReferences.find((m) => m.citationId === "nd")?.count).toBe(1);
    expect(report.uncitedReferences).toEqual([]);

    const ieeeInv = crossCheckManuscript("Bad [1-100] and [3-1] and [-1].", refs, "ieee");
    expect(ieeeInv.totalInText).toBe(2);
    expect(ieeeInv.missingFromBibliography[0].note).toContain("50");
    expect(ieeeInv.missingFromBibliography[1].note).toContain("reversed");

    // Performance guard: 100KB repeated parens stays fast
    const start = Date.now();
    extractInTextCitations("(not a cite) ".repeat(8000), "apa");
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it("fuzzy-matches co-author typos without noisy short-surname matches (#32)", () => {
    const refs = [
      makeRef({
        id: "c1",
        position: 0,
        matchedAuthors: "Yann LeCun; Yoshua Bengio; Geoffrey Hinton",
        matchedYear: 2015,
        matchedTitle: "Deep learning",
      }),
    ];
    const report = crossCheckManuscript("See (Hinten, 2015), (Hinton, 2014), and (Lee, 2015).", refs, "apa");
    expect(report.missingFromBibliography.find((m) => m.author === "Hinten")?.possibleMatchTitle).toBe("Deep learning");
    expect(report.missingFromBibliography.find((m) => m.author === "Hinton")?.possibleMatchTitle).toBe("Deep learning");
    expect(report.missingFromBibliography.find((m) => m.author === "Lee")?.possibleMatchTitle).toBeNull();
  });
});
