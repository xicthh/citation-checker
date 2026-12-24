import { describe, expect, it } from "vitest";
import { parseCitations } from "../src/lib/parser";
import {
  buildCorrectedReferenceList,
  checkCitationFormatting,
  enrichCitationsWithInText,
  formatBibtexEntry,
  formatCitationSuggestion,
  formatInTextSnippets,
  normalizeAuthorTokenCase,
  parseCitationStyle,
  splitAuthorNames,
  toSentenceCase,
  toTitleCase,
} from "../src/lib/styleChecker";
import type { CitationResult, ProviderCandidate } from "../src/types";

const sampleCandidate: ProviderCandidate = {
  provider: "crossref",
  sourceType: "journal",
  title: "Deep learning",
  authors: ["Yann LeCun", "Yoshua Bengio", "Geoffrey Hinton"],
  year: 2015,
  venue: "Nature",
  volume: "521",
  issue: "7553",
  pages: "436-444",
  publisher: null,
  edition: null,
  isbn: null,
  url: "https://doi.org/10.1038/nature14539",
  doi: "10.1038/nature14539",
  arxivId: null,
  pmid: null,
  retracted: false,
};

const baseItem = (overrides: Partial<CitationResult>): CitationResult => ({
  id: "c1",
  runId: "r1",
  position: 0,
  rawText: "raw",
  sourceType: "journal",
  parsedTitle: "Deep learning",
  parsedAuthors: "LeCun, Yann; Bengio, Yoshua",
  parsedYear: 2021,
  parsedVenue: "Nature",
  parsedIsbn: null,
  parsedUrl: null,
  parsedDoi: "10.1038/nature14539",
  parsedArxivId: null,
  parsedPmid: null,
  status: "mismatch",
  confidence: 0.95,
  matchedTitle: "Deep learning",
  matchedAuthors: "Yann LeCun; Yoshua Bengio; Geoffrey Hinton",
  matchedYear: 2015,
  matchedVenue: "Nature",
  matchedVolume: "521",
  matchedIssue: "7553",
  matchedPages: "436-444",
  matchedPublisher: null,
  matchedEdition: null,
  matchedIsbn: null,
  matchedDoi: "10.1038/nature14539",
  matchedArxivId: null,
  matchedPmid: null,
  matchedUrl: "https://doi.org/10.1038/nature14539",
  accessDate: null,
  mismatchNotes: "Year mismatch",
  provider: "crossref",
  cached: false,
  formatStatus: "issues",
  formatIssues: ["Some issue"],
  formattedSuggestion:
    "LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436-444. https://doi.org/10.1038/nature14539",
  warnings: [],
  duplicateOf: null,
  excluded: false,
  ...overrides,
});

describe("citation style checker", () => {
  it("validates properly formatted citations across all 6 styles", () => {
    const validSamples: Record<string, string> = {
      apa: "LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature. https://doi.org/10.1038/nature14539",
      mla: 'LeCun, Yann, et al. "Deep learning." Nature, 2015. https://doi.org/10.1038/nature14539.',
      chicago: 'LeCun, Yann, Yoshua Bengio, and Geoffrey Hinton. "Deep learning." Nature (2015). https://doi.org/10.1038/nature14539.',
      ieee: '[1] Y. LeCun, Y. Bengio, and G. Hinton, "Deep learning," Nature, 2015, doi:10.1038/nature14539.',
      ama: "LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521(7553):436-444. doi:10.1038/nature14539",
      harvard: "LeCun, Y., Bengio, Y. and Hinton, G. (2015) 'Deep learning', Nature. doi:10.1038/nature14539.",
    };

    for (const [style, text] of Object.entries(validSamples)) {
      const { detectedFormat, citations } = parseCitations(text, "auto");
      const res = checkCitationFormatting(
        citations[0],
        style as "apa" | "mla" | "chicago" | "ieee" | "ama" | "harvard",
        detectedFormat
      );
      expect(res.formatStatus, `Expected valid for ${style}, got: ${res.formatIssues.join(" | ")}`).toBe("valid");
      expect(res.formatIssues).toEqual([]);
    }
  });

  it("parses PubMed authors, particles, and hyphenated initials cleanly", () => {
    const parsed = splitAuthorNames(["Jinek M", "Modarelli GC", "van der Berg AB", "Jean-Luc Picard"]);
    expect(parsed[0]).toEqual({ lastName: "Jinek", firstNames: ["M"] });
    expect(parsed[1]).toEqual({ lastName: "Modarelli", firstNames: ["G", "C"] });
    expect(parsed[2]).toEqual({ lastName: "van der Berg", firstNames: ["A", "B"] });
    expect(parsed[3]).toEqual({ lastName: "Picard", firstNames: ["Jean-Luc"] });
  });

  it("preserves acronyms in sentence case and handles title case", () => {
    expect(toSentenceCase("Effects Of CRISPR And RNA On COVID-19: A Global Study")).toBe(
      "Effects of CRISPR and RNA on COVID-19: A global study"
    );
    expect(toTitleCase("effects of crispr on the brain: a study")).toContain("Study");
  });

  it("detects style-specific formatting errors for each style", () => {
    const badApa = parseCitations(
      'LeCun, Y., and Hinton, G. "Deep learning." doi:10.1038/nature14539.',
      "auto"
    );
    const apaRes = checkCitationFormatting(badApa.citations[0], "apa", badApa.detectedFormat);
    expect(apaRes.formatStatus).toBe("issues");
    expect(apaRes.formatIssues.some((i) => i.includes("parentheses"))).toBe(true);
    expect(apaRes.formatIssues.some((i) => i.includes("'&'"))).toBe(true);
    expect(apaRes.formatIssues.some((i) => i.includes("quotation marks"))).toBe(true);
    expect(apaRes.formatIssues.some((i) => i.includes("https://doi.org/"))).toBe(true);

    const badMla = parseCitations(
      'LeCun, Yann & Hinton, Geoffrey (2015). "Deep learning". doi:10.1038/nature14539',
      "auto"
    );
    expect(checkCitationFormatting(badMla.citations[0], "mla", badMla.detectedFormat).formatIssues.length).toBeGreaterThanOrEqual(4);

    const badChicago = parseCitations(
      'LeCun, Yann & Hinton, Geoffrey (2015). "Deep learning". doi:10.1038/nature14539',
      "auto"
    );
    const chicagoRes = checkCitationFormatting(badChicago.citations[0], "chicago", badChicago.detectedFormat);
    expect(chicagoRes.formatIssues.some((i) => i.includes("inside"))).toBe(true);

    const badIeee = parseCitations("LeCun, Y. & Hinton, G. (2015). Deep learning", "auto");
    const ieeeRes = checkCitationFormatting(badIeee.citations[0], "ieee", badIeee.detectedFormat);
    expect(ieeeRes.formatIssues.some((i) => i.includes("bracketed"))).toBe(true);
    expect(ieeeRes.formatIssues.some((i) => i.includes("initials before"))).toBe(true);

    const badAma = parseCitations(
      'LeCun, Y. and Hinton, G. (2015). "Deep learning." https://doi.org/10.1038/nature14539',
      "auto"
    );
    const amaRes = checkCitationFormatting(badAma.citations[0], "ama", badAma.detectedFormat);
    expect(amaRes.formatIssues.some((i) => i.includes("semicolon"))).toBe(true);
    expect(amaRes.formatIssues.some((i) => i.includes("doi:"))).toBe(true);

    const badHarvard = parseCitations('LeCun "Deep learning" 2015', "auto");
    const harvardRes = checkCitationFormatting(badHarvard.citations[0], "harvard", badHarvard.detectedFormat);
    expect(harvardRes.formatIssues.some((i) => i.includes("single quotation"))).toBe(true);
  });

  it("generates full bibliographic suggestions across source types and Chicago 10-author rule", () => {
    const bib = `@article{lecun2015,
      title = {Deep learning},
      author = {LeCun, Yann and Bengio, Yoshua and Hinton, Geoffrey},
      journal = {Nature},
      year = {2015},
      doi = {10.1038/nature14539}
    }`;
    const { detectedFormat, citations } = parseCitations(bib, "auto");
    const check = checkCitationFormatting(citations[0], "apa", detectedFormat);
    expect(check.formatStatus).toBe("not_applicable");

    expect(formatCitationSuggestion(citations[0], sampleCandidate, "apa", 0)).toBe(
      "LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436-444. https://doi.org/10.1038/nature14539"
    );
    expect(formatCitationSuggestion(citations[0], sampleCandidate, "ama", 0)).toContain(
      "2015;521(7553):436-444."
    );
    expect(formatCitationSuggestion(citations[0], sampleCandidate, "ieee", 0)).toContain(
      "vol. 521, no. 7553, pp. 436-444, 2015"
    );

    // Book with publisher & edition
    const bookCand: ProviderCandidate = {
      ...sampleCandidate,
      sourceType: "book",
      venue: null,
      volume: null,
      issue: null,
      pages: null,
      publisher: "MIT Press",
      edition: "2",
      doi: null,
      url: null,
    };
    const bookSuggestion = formatCitationSuggestion(
      { ...citations[0], sourceType: "book", venue: null, doi: null },
      bookCand,
      "apa",
      0
    );
    expect(bookSuggestion).toContain("MIT Press");

    // Web source with Harvard Available at
    const webSug = formatCitationSuggestion(
      {
        ...citations[0],
        sourceType: "web",
        venue: "WHO",
        url: "https://example.org/report",
        accessDate: "March 4, 2024",
        doi: null,
      },
      null,
      "harvard",
      0
    );
    expect(webSug).toContain("Available at: https://example.org/report");

    // Double punctuation guard for question mark titles
    const qSug = formatCitationSuggestion(
      { ...citations[0], title: "Why study AI?" },
      null,
      "apa",
      0
    );
    expect(qSug).toContain("Why study AI?");
    expect(qSug).not.toContain("?.");

    // Chicago > 10 authors truncates to 7 + et al.
    const twelveAuthors = Array.from({ length: 12 }, (_, i) => `First${i} Last${i}`);
    const chicagoSug = formatCitationSuggestion(
      citations[0],
      { ...sampleCandidate, authors: twelveAuthors },
      "chicago",
      0
    );
    expect(chicagoSug).toContain("et al.");
    expect(chicagoSug).not.toContain("Last11");
  });

  it("validates 14-author APA 7th citations without et al.", () => {
    const raw =
      "D’Aquino, L., Cozzolino, R., Nardone, G., Borelli, G., Gambale, E., Sighicelli, M., Menegoni, P., Modarelli, G. C., Rimauro, J., Chianese, E., Nenna, G., Fasolino, T., D’Urso, G., & Montoro, P. (2023). Effects of White and Blue-Red Light on Growth and Metabolism of Basil Grown under Microcosm Conditions. Plants, 12(7), 1450. https://doi.org/10.3390/plants12071450";
    const { detectedFormat, citations } = parseCitations(raw, "auto");
    expect(checkCitationFormatting(citations[0], "apa", detectedFormat).formatStatus).toBe("valid");
    const suggestion = formatCitationSuggestion(citations[0], null, "apa", 0);
    expect(suggestion).toContain("D'Aquino, L.");
    expect(suggestion).toContain("Modarelli, G. C.");
    expect(suggestion).toContain("& Montoro, P.");
    expect(suggestion).not.toContain("et al.");
  });

  it("escapes BibTeX special characters without trailing commas", () => {
    const special = baseItem({
      matchedTitle: "100% Growth & $50 #1_test",
      matchedVenue: "A&B Journal",
      matchedDoi: null,
      parsedDoi: null,
      matchedUrl: null,
      matchedYear: 2020,
    });
    const bib = formatBibtexEntry(special, new Set());
    expect(bib).toContain("\\%");
    expect(bib).toContain("\\&");
    expect(bib).toContain("\\$");
    expect(bib).toContain("\\#");
    expect(bib).toContain("\\_");
    expect(bib).not.toMatch(/,\s*\n\}/);
  });

  it("builds reference lists with sorting, 2020a/2020b disambiguation, duplicate/excluded filtering, HTML, and RTF", () => {
    const items: CitationResult[] = [
      baseItem({ id: "c1", position: 0, status: "verified", matchedAuthors: "Zebra, Zoe", matchedYear: 2020, matchedTitle: "Z study" }),
      baseItem({ id: "c2", position: 1, status: "verified", matchedAuthors: "Alpha, Ann", matchedYear: 2020, matchedTitle: "Beta study" }),
      baseItem({ id: "c3", position: 2, status: "verified", matchedAuthors: "Alpha, Ann", matchedYear: 2020, matchedTitle: "Alpha study" }),
      baseItem({ id: "c4", position: 3, status: "verified", duplicateOf: "c3", matchedAuthors: "Alpha, Ann", matchedYear: 2020, matchedTitle: "Alpha study" }),
      baseItem({ id: "c5", position: 4, status: "verified", excluded: true, matchedAuthors: "Excluded, Ed", matchedYear: 2020, matchedTitle: "Skip me" }),
      baseItem({ id: "c6", position: 5, status: "not_found", matchedTitle: null, matchedAuthors: null, matchedYear: null, parsedTitle: "Unverified Paper" }),
      baseItem({ id: "c7", position: 6, status: "retracted", matchedTitle: "Retracted Paper" }),
    ];

    const plain = buildCorrectedReferenceList(items, "apa", "text");
    expect(plain.includedCount).toBe(3);
    expect(plain.skippedCount).toBe(4);
    expect(plain.text.indexOf("Alpha, A.")).toBeLessThan(plain.text.indexOf("Zebra, Z."));
    expect(plain.text).toContain("2020a");
    expect(plain.text).toContain("2020b");
    expect(plain.text).not.toContain("Skip me");
    expect(plain.text).not.toContain("Unverified Paper");
    expect(plain.text).not.toContain("Retracted Paper");
    expect(plain.html).toContain("<i>");
    expect(plain.html).toContain("<p");

    const forced = buildCorrectedReferenceList(items, "apa", "text", { includeUnverified: true });
    expect(forced.includedCount).toBe(3);
    expect(forced.text).not.toContain("Unverified Paper");
    expect(forced.text).not.toContain("Retracted Paper");

    const rtf = buildCorrectedReferenceList(items, "apa", "rtf");
    expect(rtf.text).toContain("{\\rtf1\\ansi");
    expect(rtf.text).toContain("\\li720\\fi-720");
    expect(rtf.text).toContain("\\i ");

    const ieee = buildCorrectedReferenceList(items, "ieee", "text");
    expect(ieee.text).toContain("[1]");
    expect(ieee.text).toContain("[3]");
    expect(ieee.text).not.toContain("[4]");

    const md = buildCorrectedReferenceList(items, "apa", "markdown");
    expect(md.text).toContain("- Alpha, A.");

    const ris = buildCorrectedReferenceList(items, "apa", "ris");
    expect(ris.text).toContain("TY  - JOUR");
    expect(ris.text).toContain("VL  - 521");
    expect(ris.text).toContain("IS  - 7553");
    expect(ris.text).toContain("SP  - 436");
    expect(ris.text).toContain("EP  - 444");
    expect(ris.text).toContain("ER  - ");
  });

  it("formats in-text variants across all 6 styles, PubMed names, particles, ranges, and no-author fallback", () => {
    const threeAuthors = baseItem({
      matchedAuthors: "Yann LeCun; Yoshua Bengio; Geoffrey Hinton",
      matchedYear: 2015,
    });
    const apa = formatInTextSnippets(threeAuthors, "apa", 0, "p. 436");
    expect(apa.parenthetical).toBe("(LeCun et al., 2015, p. 436)");
    expect(apa.narrative).toBe("LeCun et al. (2015, p. 436)");
    expect(apa.variants.map((v) => `${v.label}:${v.text}`)).toEqual([
      "Parenthetical:(LeCun et al., 2015, p. 436)",
      "Narrative:LeCun et al. (2015, p. 436)",
    ]);

    const apaRange = formatInTextSnippets(threeAuthors, "apa", 0, "436-440");
    expect(apaRange.parenthetical).toBe("(LeCun et al., 2015, pp. 436-440)");

    const twoAuthors = baseItem({
      matchedAuthors: "Jinek M; Doudna JA",
      matchedYear: 2012,
    });
    expect(formatInTextSnippets(twoAuthors, "apa", 0).parenthetical).toBe("(Jinek & Doudna, 2012)");
    expect(formatInTextSnippets(twoAuthors, "apa", 0).narrative).toBe("Jinek and Doudna (2012)");

    const particle = baseItem({ matchedAuthors: "van der Berg AB", matchedYear: 2021 });
    expect(formatInTextSnippets(particle, "apa", 0).parenthetical).toBe("(van der Berg, 2021)");

    expect(formatInTextSnippets(threeAuthors, "mla", 0, "436").parenthetical).toBe("(LeCun et al. 436)");
    expect(formatInTextSnippets(threeAuthors, "mla", 0, "436").narrative).toBe("LeCun et al. (436)");

    // Chicago 3 authors vs 4 authors
    expect(formatInTextSnippets(threeAuthors, "chicago", 0, "436").parenthetical).toBe(
      "(LeCun, Bengio, and Hinton 2015, 436)"
    );
    const fourAuthors = baseItem({
      matchedAuthors: "A First; B Second; C Third; D Fourth",
      matchedYear: 2020,
    });
    expect(formatInTextSnippets(fourAuthors, "chicago", 0, "12").parenthetical).toBe(
      "(First et al. 2020, 12)"
    );

    expect(formatInTextSnippets(threeAuthors, "harvard", 0, "436-438").parenthetical).toBe(
      "(LeCun et al., 2015, pp. 436-438)"
    );

    const ieee = formatInTextSnippets(threeAuthors, "ieee", 2, "436");
    expect(ieee.variants.map((v) => `${v.label}:${v.text}`)).toEqual([
      "Numeric:[3, p. 436]",
      "Narrative:LeCun et al. [3, p. 436]",
    ]);

    const ama = formatInTextSnippets(threeAuthors, "ama", 1, "436-440");
    expect(ama.variants.map((v) => `${v.label}:${v.text}`)).toEqual([
      "Superscript:²(pp436-440)",
      "Narrative:LeCun et al²(pp436-440)",
    ]);

    // No-author shortened title fallback + single numeric IEEE variant
    const noAuthor = baseItem({
      matchedAuthors: null,
      parsedAuthors: null,
      matchedTitle: "Global Renewable Energy Outlook Report 2024",
      matchedYear: 2024,
    });
    expect(formatInTextSnippets(noAuthor, "apa", 0).parenthetical).toBe(
      '("Global Renewable Energy Outlook," 2024)'
    );
    expect(formatInTextSnippets(noAuthor, "harvard", 0).parenthetical).toBe(
      "('Global Renewable Energy Outlook', 2024)"
    );
    expect(formatInTextSnippets(noAuthor, "ieee", 0).variants).toEqual([
      { kind: "numeric", label: "Numeric", text: "[1]" },
    ]);
  });

  it("enriches citations with disambiguated years, numeric indices, and empty arrays for unusable items", () => {
    const list = [
      baseItem({ id: "z1", position: 0, status: "verified", matchedAuthors: "Zoe Zebra", matchedYear: 2020, matchedTitle: "Z study" }),
      baseItem({ id: "a2", position: 1, status: "verified", matchedAuthors: "Ann Alpha", matchedYear: 2020, matchedTitle: "Beta study" }),
      baseItem({ id: "a1", position: 2, status: "verified", matchedAuthors: "Ann Alpha", matchedYear: 2020, matchedTitle: "Alpha study" }),
      baseItem({ id: "nf", position: 3, status: "not_found", matchedTitle: null, matchedAuthors: null, matchedYear: null }),
      baseItem({ id: "rt", position: 4, status: "retracted", matchedTitle: "Retracted study" }),
    ];

    const enrichedApa = enrichCitationsWithInText(list, "apa");
    expect(enrichedApa.find((c) => c.id === "a1")?.inTextCitations?.[0].text).toBe("(Alpha, 2020a)");
    expect(enrichedApa.find((c) => c.id === "a2")?.inTextCitations?.[0].text).toBe("(Alpha, 2020b)");
    expect(enrichedApa.find((c) => c.id === "z1")?.inTextCitations?.[0].text).toBe("(Zebra, 2020)");
    expect(enrichedApa.find((c) => c.id === "nf")?.inTextCitations).toEqual([]);
    expect(enrichedApa.find((c) => c.id === "nf")?.inTextMeta).toBeNull();
    expect(enrichedApa.find((c) => c.id === "rt")?.inTextCitations).toEqual([]);

    const enrichedIeee = enrichCitationsWithInText(list, "ieee");
    expect(enrichedIeee.find((c) => c.id === "z1")?.inTextCitations?.[0].text).toBe("[1]");
    expect(enrichedIeee.find((c) => c.id === "a2")?.inTextCitations?.[0].text).toBe("[2]");
    expect(enrichedIeee.find((c) => c.id === "a1")?.inTextCitations?.[0].text).toBe("[3]");
    expect(enrichedIeee.find((c) => c.id === "nf")?.inTextCitations).toEqual([]);
  });

  it("strictly validates citation styles with parseCitationStyle (#29)", () => {
    for (const style of ["apa", "APA", "Mla", "chicago", "IEEE", "ama", "harvard"]) {
      expect(parseCitationStyle(style)).toBe(style.toLowerCase());
    }
    for (const bad of ["", "   ", "vancouver", "bogus", "__proto__", "constructor", null, undefined, 123, {}]) {
      expect(parseCitationStyle(bad)).toBeNull();
    }
  });

  it("round-trips formattedSuggestion cleanly across all 6 styles (#20)", () => {
    const parsed = parseCitations(
      "LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436-444. https://doi.org/10.1038/nature14539",
      "auto"
    ).citations[0];

    for (const style of ["apa", "mla", "chicago", "ieee", "ama", "harvard"] as const) {
      const suggestion = formatCitationSuggestion(parsed, sampleCandidate, style, 0);
      expect(suggestion).not.toBeNull();
      const reparsed = parseCitations(suggestion!, "auto");
      const check = checkCitationFormatting(reparsed.citations[0], style, reparsed.detectedFormat);
      expect(
        check.formatStatus,
        `Round-trip failed for ${style}: ${suggestion} -> ${check.formatIssues.join(" | ")}`
      ).toBe("valid");
      expect(check.formatIssues).toEqual([]);
    }
  });

  it("treats lowercase RIS entries as not_applicable for style checking (#27 P89)", () => {
    const lowerRis = "ty  - jour\nau  - Smith, John\nti  - Lowercase RIS\npy  - 2020\ner  - ";
    const { detectedFormat, citations } = parseCitations(lowerRis, "auto");
    expect(detectedFormat).toBe("ris");
    expect(checkCitationFormatting(citations[0], "apa", detectedFormat)).toEqual({
      formatStatus: "not_applicable",
      formatIssues: [],
    });
  });

  it("normalizes ALL-CAPS Crossref surnames across all 6 styles while preserving mixed-case and org acronyms (#24)", () => {
    expect(normalizeAuthorTokenCase("WATSON")).toBe("Watson");
    expect(normalizeAuthorTokenCase("CRICK")).toBe("Crick");
    expect(normalizeAuthorTokenCase("LeCun")).toBe("LeCun");
    expect(normalizeAuthorTokenCase("MCDONALD")).toBe("McDonald");
    expect(normalizeAuthorTokenCase("MACK")).toBe("Mack");
    expect(normalizeAuthorTokenCase("O'BRIEN")).toBe("O'Brien");
    expect(normalizeAuthorTokenCase("D'AQUINO")).toBe("D'Aquino");
    expect(normalizeAuthorTokenCase("VAN DER WAALS")).toBe("van der Waals");
    expect(normalizeAuthorTokenCase("SMITH-JONES")).toBe("Smith-Jones");
    expect(normalizeAuthorTokenCase("GARCÍA")).toBe("García");
    expect(normalizeAuthorTokenCase("MÜLLER")).toBe("Müller");
    expect(normalizeAuthorTokenCase("HE")).toBe("He");
    expect(normalizeAuthorTokenCase("LI")).toBe("Li");
    expect(normalizeAuthorTokenCase("WHO")).toBe("WHO");
    expect(normalizeAuthorTokenCase("IEEE")).toBe("IEEE");
    expect(normalizeAuthorTokenCase("NASA")).toBe("NASA");

    const watsonItem = baseItem({
      matchedAuthors: "J. D. WATSON; F. H. C. CRICK",
      matchedYear: 1953,
      matchedTitle: "Molecular structure",
      matchedDoi: "10.1038/171737a0",
    });
    expect(formatInTextSnippets(watsonItem, "apa", 0).parenthetical).toBe("(Watson & Crick, 1953)");
    expect(formatInTextSnippets(watsonItem, "mla", 0).parenthetical).toBe("(Watson and Crick)");
    expect(formatInTextSnippets(watsonItem, "chicago", 0).parenthetical).toBe("(Watson and Crick 1953)");
    expect(formatInTextSnippets(watsonItem, "harvard", 0).parenthetical).toBe("(Watson and Crick, 1953)");
    expect(formatInTextSnippets(watsonItem, "ieee", 0).narrative).toBe("Watson and Crick [1]");
    expect(formatInTextSnippets(watsonItem, "ama", 0).narrative).toBe("Watson and Crick¹");

    const parsed = parseCitations("Watson, J. D. (1953). Molecular structure.", "auto").citations[0];
    const sug = formatCitationSuggestion(
      parsed,
      { ...sampleCandidate, authors: ["J. D. WATSON", "F. H. C. CRICK"], year: 1953, doi: "10.1038/171737a0" },
      "apa",
      0
    );
    expect(sug).toContain("Watson, J. D., & Crick, F. H. C.");
  });

  it("assigns year suffixes consistently across NFKD diacritic variants (#23)", () => {
    const items = [
      baseItem({ id: "g1", position: 0, status: "verified", matchedAuthors: "Ana García", matchedYear: 2020, matchedTitle: "Alpha" }),
      baseItem({ id: "g2", position: 1, status: "verified", matchedAuthors: "Ana Garcia", matchedYear: 2020, matchedTitle: "Beta" }),
    ];
    const enriched = enrichCitationsWithInText(items, "apa");
    expect(enriched.map((c) => c.inTextMeta?.yearLabel).sort()).toEqual(["2020a", "2020b"]);
  });

  it("allows organization authors across all 6 styles without false inversion/conjunction errors", () => {
    const orgCitations = [
      "Soltech. (n.d.). Basil. Soltech. https://soltech.com/blogs/blog/basil",
      "Nitsan. (2024, March 25). Growing basil in hydroponics. https://example.com/basil",
      "World Health Organization. (2020). Global report on food safety. https://www.who.int/report",
      "UMN Extension. (2023). Growing basil indoors. https://extension.umn.edu/basil",
      "Light Science Technologies. (2024). Hydroponic lighting guide. https://lightsciencetech.com/guide",
      "Western Institute for Food Safety & Security & Food and Drug Administration. (2021). Basil PDF. https://wifss.ucdavis.edu/Basil_PDF.pdf",
    ];
    for (const raw of orgCitations) {
      const parsed = parseCitations(raw, "auto").citations[0];
      const apa = checkCitationFormatting(parsed, "apa", "text");
      expect(apa.formatIssues, `APA false issue on: ${raw}`).not.toContain(
        "Start APA references with the author's surname followed by a comma and initials, e.g., Smith, J."
      );
      expect(apa.formatStatus, `APA failed on: ${raw} -> ${apa.formatIssues.join(" | ")}`).toBe("valid");
    }

    // Also exempt in MLA, Chicago, IEEE, AMA, and Harvard
    const mla = checkCitationFormatting(
      parseCitations('World Health Organization. "Global Report." 2020. https://www.who.int/report.', "auto").citations[0],
      "mla",
      "text"
    );
    expect(mla.formatIssues).not.toContain("Invert the first author's name in MLA style: Last Name, First Name.");

    const chicagoOrg = checkCitationFormatting(
      parseCitations('Western Institute for Food Safety & Security. "Guide." 2021.', "auto").citations[0],
      "chicago",
      "text"
    );
    expect(chicagoOrg.formatIssues).not.toContain("Chicago Bibliography style uses 'and' (not '&') before the last author.");
    expect(chicagoOrg.formatIssues).not.toContain("Invert the first author's name in Chicago Bibliography style: Last Name, First Name.");

    const harvardOrg = checkCitationFormatting(
      parseCitations("World Health Organization (2020) 'Global report'.", "auto").citations[0],
      "harvard",
      "text"
    );
    expect(harvardOrg.formatIssues).not.toContain(
      "Start Harvard references with the author's surname followed by a comma and initials (e.g., Smith, J.)."
    );

    // Uninverted personal names must STILL be flagged
    const badPersonal = parseCitations("John Smith (2020). Some study title. Journal, 1(2), 3-4.", "auto").citations[0];
    expect(checkCitationFormatting(badPersonal, "apa", "text").formatIssues).toContain(
      "Start APA references with the author's surname followed by a comma and initials, e.g., Smith, J."
    );

    // Keep org uninverted in suggestions, in-text, and double-braced in BibTeX
    const whoParsed = parseCitations("World Health Organization. (2020). Global health report.", "auto").citations[0];
    const whoSug = formatCitationSuggestion(whoParsed, null, "apa", 0);
    expect(whoSug).toContain("World Health Organization.");
    expect(whoSug).not.toContain("Organization, W. H.");

    const whoItem = baseItem({
      parsedAuthors: "World Health Organization",
      matchedAuthors: null,
      parsedTitle: "Global health report",
      matchedTitle: null,
      parsedYear: 2020,
      matchedYear: null,
      provider: "manual",
    });
    expect(formatInTextSnippets(whoItem, "apa", 0).parenthetical).toBe("(World Health Organization, 2020)");
    expect(formatBibtexEntry(whoItem, new Set())).toContain("author = {{World Health Organization}}");
  });

  it("preserves submitted volume, issue, and pages in reference lists when matched fields are null", () => {
    const manualItem = baseItem({
      status: "verified",
      provider: "manual",
      rawText: "Marwat, S. K., Khan, M. S., & Ghulam, S. (2011). Botanical survey of basil. Asian Journal of Chemistry, 23(9), 3773-3782.",
      parsedAuthors: "Marwat, S. K., Khan, M. S., & Ghulam, S.",
      parsedYear: 2011,
      parsedTitle: "Botanical survey of basil",
      parsedVenue: "Asian Journal of Chemistry",
      matchedTitle: null,
      matchedAuthors: null,
      matchedYear: null,
      matchedVenue: null,
      matchedVolume: null,
      matchedIssue: null,
      matchedPages: null,
      matchedDoi: null,
      matchedUrl: null,
    });
    const list = buildCorrectedReferenceList([manualItem], "apa", "text");
    expect(list.includedCount).toBe(1);
    expect(list.text).toContain("23(9), 3773-3782");

    const parsedDoaj = parseCitations(
      "Ardelean, M., & Don, I. (2018). Effect of LED lighting on basil. Food and Environment Safety Journal, 17(1).",
      "auto"
    ).citations[0];
    const sugDoaj = formatCitationSuggestion(
      parsedDoaj,
      { ...sampleCandidate, authors: ["Mirela ARDELEAN", "Ioan DON"], year: 2018 },
      "apa",
      0
    );
    expect(sugDoaj).toContain("Ardelean, M., & Don, I.");
    expect(sugDoaj).not.toContain("Ioan, D. O. N.");
  });
});
