import { describe, expect, it } from "vitest";
import { classifyMatch, evaluateAuthors, extractSurnames, titleSimilarity } from "../src/lib/matcher";
import type { ParsedCitation, ProviderCandidate } from "../src/types";

const baseParsed: ParsedCitation = {
  position: 0,
  rawText: "Deep learning. LeCun, Y. (2015).",
  sourceType: "journal",
  title: "Deep learning",
  authors: "LeCun, Yann; Bengio, Yoshua",
  year: 2015,
  venue: "Nature",
  volume: null,
  issue: null,
  pages: null,
  publisher: null,
  edition: null,
  isbn: null,
  url: null,
  accessDate: null,
  doi: "10.1038/nature14539",
  arxivId: null,
  pmid: null,
};

const baseCandidate: ProviderCandidate = {
  provider: "crossref",
  sourceType: "journal",
  title: "Deep learning",
  authors: ["Yann LeCun", "Yoshua Bengio", "Geoffrey Hinton"],
  year: 2015,
  venue: "Nature",
  volume: "521",
  issue: "7553",
  pages: "436-444",
  publisher: "Springer Science and Business Media LLC",
  edition: null,
  isbn: null,
  url: "https://doi.org/10.1038/nature14539",
  doi: "10.1038/nature14539",
  arxivId: null,
  pmid: null,
  retracted: false,
};

describe("citation matcher", () => {
  it("computes high similarity for equivalent normalized titles", () => {
    expect(titleSimilarity("Attention Is All You Need!", "attention is all you need")).toBe(1);
    expect(titleSimilarity("Deep Learning", "Completely Unrelated Potato Recipes")).toBeLessThan(0.3);
  });

  it("extracts surnames from standard and PubMed author formats including particles", () => {
    expect([...extractSurnames("LeCun, Yann; Bengio, Yoshua")]).toEqual(["lecun", "bengio"]);
    expect([...extractSurnames(["Yann LeCun", "Geoffrey Hinton"])]).toEqual(["lecun", "hinton"]);
    expect([...extractSurnames(["Jinek M", "Modarelli GC", "van der Berg AB"])]).toEqual([
      "jinek",
      "modarelli",
      "berg",
    ]);
    expect([...extractSurnames("Garcia, Ana Jo")]).toEqual(["garcia"]);
  });

  it("classifies exact verified match", () => {
    const res = classifyMatch(baseParsed, baseCandidate, true);
    expect(res.status).toBe("verified");
    expect(res.confidence).toBeGreaterThanOrEqual(0.95);
    expect(res.mismatchNotes).toBeNull();
  });

  it("flags year and author mismatches on exact ID", () => {
    const res = classifyMatch(
      { ...baseParsed, year: 2021, authors: "Totally Fake" },
      baseCandidate,
      true
    );
    expect(res.status).toBe("mismatch");
    expect(res.mismatchNotes).toContain("Year mismatch");
    expect(res.mismatchNotes).toContain("Author mismatch");
  });

  it("flags retracted publications while retaining mismatch notes", () => {
    const res = classifyMatch(
      { ...baseParsed, year: 2021 },
      { ...baseCandidate, retracted: true },
      true
    );
    expect(res.status).toBe("retracted");
    expect(res.mismatchNotes).toContain("Retraction notice");
    expect(res.mismatchNotes).toContain("Year mismatch");
  });

  it("distinguishes provider errors from genuine not_found", () => {
    const notFound = classifyMatch(baseParsed, null, false, false);
    expect(notFound.status).toBe("not_found");
    expect(notFound.mismatchNotes).toContain("manual check needed");

    const tempError = classifyMatch(baseParsed, null, false, true);
    expect(tempError.status).toBe("not_found");
    expect(tempError.mismatchNotes).toContain("Temporarily unable to reach");
  });

  it("verifies long 14-author APA citation against Crossref metadata without false mismatch", () => {
    const surnames = extractSurnames(
      "D'Aquino, L., Cozzolino, R., Modarelli, G. C., & Montoro, P."
    );
    expect(surnames.has("aquino")).toBe(true);
    expect(surnames.has("cozzolino")).toBe(true);
    expect(surnames.has("modarelli")).toBe(true);
    expect(surnames.has("montoro")).toBe(true);

    const parsed: ParsedCitation = {
      ...baseParsed,
      rawText:
        "D'Aquino, L., Cozzolino, R., Nardone, G., Borelli, G., Gambale, E., Sighicelli, M., Menegoni, P., Modarelli, G. C., Rimauro, J., Chianese, E., Nenna, G., Fasolino, T., D'Urso, G., & Montoro, P. (2023). Effects of White and Blue-Red Light on Growth and Metabolism of Basil Grown under Microcosm Conditions. Plants, 12(7), 1450. https://doi.org/10.3390/plants12071450",
      title:
        "Effects of White and Blue-Red Light on Growth and Metabolism of Basil Grown under Microcosm Conditions",
      authors:
        "D'Aquino, L., Cozzolino, R., Nardone, G., Borelli, G., Gambale, E., Sighicelli, M., Menegoni, P., Modarelli, G. C., Rimauro, J., Chianese, E., Nenna, G., Fasolino, T., D'Urso, G., & Montoro, P",
      year: 2023,
      venue: null,
      doi: "10.3390/plants12071450",
    };

    const candidate: ProviderCandidate = {
      ...baseCandidate,
      title:
        "Effects of White and Blue-Red Light on Growth and Metabolism of Basil Grown under Microcosm Conditions",
      authors: [
        "Luigi d'Aquino",
        "Rosaria Cozzolino",
        "Giovanni Nardone",
        "Gianni Borelli",
        "Emilia Gambale",
        "Maria Sighicelli",
        "Patrizia Menegoni",
        "Giuseppe Carlo Modarelli",
        "Juri Rimauro",
        "Elena Chianese",
        "Giovanni Nenna",
        "Tiziana Fasolino",
        "Gilda D'Urso",
        "Paola Montoro",
      ],
      year: 2023,
      venue: "Plants",
      volume: "12",
      issue: "7",
      pages: "1450",
      url: "https://doi.org/10.3390/plants12071450",
      doi: "10.3390/plants12071450",
    };

    const res = classifyMatch(parsed, candidate, true);
    expect(res.status).toBe("verified");
    expect(res.mismatchNotes).toBeNull();
  });

  it("strips status prefixes, identifies notices, and equates nets/networks safely", async () => {
    const { isNoticeCandidate, stripStatusPrefix } = await import("../src/lib/matcher");
    expect(stripStatusPrefix("RETRACTED: Ileal-lymphoid-nodular hyperplasia")).toBe(
      "Ileal-lymphoid-nodular hyperplasia"
    );
    expect(stripStatusPrefix("RETRACTED ARTICLE: Stimulus-triggered fate conversion")).toBe(
      "Stimulus-triggered fate conversion"
    );
    expect(titleSimilarity("Generative adversarial nets", "Generative adversarial networks")).toBe(
      1
    );
    expect(
      titleSimilarity("Generative adversarial nets", "Triple Generative Adversarial Nets")
    ).toBeLessThan(0.85);
    expect(
      isNoticeCandidate({
        ...baseCandidate,
        title: "Retraction—Ileal-lymphoid-nodular hyperplasia",
        authors: ["The Editors of The Lancet"],
      })
    ).toBe(true);
    expect(
      isNoticeCandidate({
        ...baseCandidate,
        title: "RETRACTED: Ileal-lymphoid-nodular hyperplasia",
        authors: ["AJ Wakefield"],
      })
    ).toBe(false);
  });

  it("verifies exact-ISBN real books (CLRS, Bishop PRML, Sutton & Barto) while keeping wrong-book mismatch", () => {
    // T107 CLRS (3rd ed.)
    expect(
      classifyMatch(
        {
          ...baseParsed,
          sourceType: "book",
          title: "Introduction to Algorithms (3rd ed.)",
          authors: "Cormen, T. H., Leiserson, C. E., Rivest, R. L., & Stein, C.",
          year: 2009,
          isbn: "9780262033848",
          doi: null,
        },
        {
          ...baseCandidate,
          provider: "openlibrary",
          sourceType: "book",
          title: "Introduction to Algorithms",
          authors: [
            "Thomas H. Cormen",
            "Charles E. Leiserson",
            "Ronald L. Rivest",
            "Clifford Stein",
          ],
          year: 2009,
          isbn: "9780262033848",
          doi: null,
        },
        true
      ).status
    ).toBe("verified");

    // T108 Bishop PRML (series parenthetical + OpenLibrary printing year 2006 vs 2008)
    expect(
      classifyMatch(
        {
          ...baseParsed,
          sourceType: "book",
          title: "Pattern Recognition and Machine Learning",
          authors: "Bishop, C. M.",
          year: 2006,
          isbn: "9780387310732",
          doi: null,
        },
        {
          ...baseCandidate,
          provider: "openlibrary",
          sourceType: "book",
          title: "Pattern Recognition and Machine Learning (Information Science and Statistics)",
          authors: ["Christopher M. Bishop"],
          year: 2008,
          isbn: "9780387310732",
          doi: null,
        },
        true
      ).status
    ).toBe("verified");

    // T138 Sutton & Barto (subtitle + edition + single author returned by OpenLibrary)
    expect(
      classifyMatch(
        {
          ...baseParsed,
          sourceType: "book",
          title: "Reinforcement learning: An introduction (2nd ed.)",
          authors: "Sutton, R. S., & Barto, A. G.",
          year: 2018,
          isbn: "9780262039246",
          doi: null,
        },
        {
          ...baseCandidate,
          provider: "openlibrary",
          sourceType: "book",
          title: "Reinforcement Learning: An Introduction",
          authors: ["Richard S. Sutton"],
          year: 2018,
          isbn: "9780262039246",
          doi: null,
        },
        true
      ).status
    ).toBe("verified");

    // T055 Negative control: Goodfellow Deep Learning + CLRS ISBN must stay mismatch
    expect(
      classifyMatch(
        {
          ...baseParsed,
          sourceType: "book",
          title: "Deep Learning",
          authors: "Goodfellow, I., Bengio, Y., & Courville, A.",
          year: 2016,
          isbn: "9780262033848",
          doi: null,
        },
        {
          ...baseCandidate,
          provider: "openlibrary",
          sourceType: "book",
          title: "Introduction to Algorithms",
          authors: ["Thomas H. Cormen", "Charles E. Leiserson"],
          year: 2009,
          isbn: "9780262033848",
          doi: null,
        },
        true
      ).status
    ).toBe("mismatch");
  });

  it("rejects fabricated generic titles and authorless candidates while keeping real 2-word papers verified", () => {
    // T084 Taylor, P. (2022). Editorial. Science.
    const t084 = classifyMatch(
      {
        ...baseParsed,
        title: "Editorial",
        authors: "Taylor, P.",
        year: 2022,
        venue: "Science",
        doi: null,
      },
      {
        ...baseCandidate,
        title: "Editorial",
        authors: ["Becky Parry", "Lucy Taylor", "Sabine Little"],
        year: 2022,
        venue: "Literacy",
        publisher: "Wiley",
        doi: "10.1111/lit.12273",
      },
      false
    );
    expect(t084.status).toBe("not_found");
    expect(t084.confidence).toBe(0);

    // T089 Adams, T. (2017). Neural networks. MIT. (authorless candidate)
    const t089 = classifyMatch(
      {
        ...baseParsed,
        title: "Neural networks",
        authors: "Adams, T.",
        year: 2017,
        venue: "MIT",
        doi: null,
      },
      {
        ...baseCandidate,
        title: "Neural Networks",
        authors: [],
        year: 2017,
        venue: "Neural Networks",
        publisher: "Elsevier",
        doi: "10.1016/s0893-6080(16)30177-0",
      },
      false
    );
    expect(t089.status).toBe("not_found");
    expect(t089.confidence).toBe(0);

    // T081 / T131 Smith (2020). Deep learning.
    const t081 = classifyMatch(
      { ...baseParsed, title: "Deep learning", authors: "Smith, J.", year: 2020, doi: null },
      {
        ...baseCandidate,
        provider: "arxiv",
        title: "Deep Learning",
        authors: ["Nicholas G. Polson", "Vadim O. Sokolov"],
        year: 2018,
        venue: "arXiv",
        doi: null,
      },
      false
    );
    expect(t081.status).toBe("not_found");
    expect(t081.confidence).toBe(0);

    // T082 Anderson, K. (2021). Introduction.
    expect(
      classifyMatch(
        {
          ...baseParsed,
          title: "Introduction",
          authors: "Anderson, K.",
          year: 2021,
          venue: "Journal of Science",
          doi: null,
        },
        {
          ...baseCandidate,
          title: "Introduction",
          authors: ["Alicia K. Jackson"],
          year: 2021,
          venue: "The Recovered Life of Isaac Anderson",
          doi: "10.14325/mississippi/9781496835147.003.0001",
        },
        false
      ).status
    ).toBe("not_found");

    // T085 White, S. (2023). Machine learning. IEEE.
    expect(
      classifyMatch(
        {
          ...baseParsed,
          title: "Machine learning",
          authors: "White, S.",
          year: 2023,
          venue: "IEEE",
          doi: null,
        },
        {
          ...baseCandidate,
          provider: "arxiv",
          title: "Machine Learning",
          authors: ["Javier M. Duarte", "Uros Seljak"],
          year: 2025,
          venue: "arXiv",
          doi: null,
        },
        false
      ).status
    ).toBe("not_found");

    // Real 2-word controls must remain verified
    expect(
      classifyMatch(
        {
          ...baseParsed,
          title: "Deep learning",
          authors: "LeCun, Y., Bengio, Y., & Hinton, G.",
          year: 2015,
          doi: null,
        },
        baseCandidate,
        false
      ).status
    ).toBe("verified");

    expect(
      classifyMatch(
        {
          ...baseParsed,
          title: "Deep learning",
          authors: "Polson, N. G., & Sokolov, V. O.",
          year: 2018,
          venue: null,
          doi: null,
        },
        {
          ...baseCandidate,
          provider: "arxiv",
          title: "Deep Learning",
          authors: ["Nicholas G. Polson", "Vadim O. Sokolov"],
          year: 2018,
          venue: "arXiv",
          doi: null,
        },
        false
      ).status
    ).toBe("verified");

    // T069 LeCun 2013 vs 2015 (journal year tolerance stays 1!)
    const t069 = classifyMatch(
      {
        ...baseParsed,
        title: "Deep learning",
        authors: "LeCun, Y., Bengio, Y., & Hinton, G.",
        year: 2013,
        venue: "Nature",
        doi: null,
      },
      baseCandidate,
      false
    );
    expect(t069.status).toBe("mismatch");
    expect(t069.confidence).toBeLessThan(1);
    expect(t069.mismatchNotes).toContain("Year mismatch");
  });

  it("flags unverified coauthors and first-author mismatches while allowing APA ellipsis and compounds", () => {
    // T079 Vaswani & Fakeguy
    const t079 = classifyMatch(
      {
        ...baseParsed,
        title: "Attention is all you need",
        authors: "Vaswani, A., & Fakeguy, Z.",
        year: 2017,
        venue: "NeurIPS",
        doi: null,
      },
      {
        ...baseCandidate,
        provider: "arxiv",
        title: "Attention Is All You Need",
        authors: [
          "Ashish Vaswani",
          "Noam Shazeer",
          "Niki Parmar",
          "Jakob Uszkoreit",
          "Llion Jones",
          "Aidan N. Gomez",
          "Łukasz Kaiser",
          "Illia Polosukhin",
        ],
        year: 2017,
        venue: "arXiv",
        doi: null,
      },
      false
    );
    expect(t079.status).toBe("mismatch");
    expect(t079.confidence).toBeLessThan(1);
    expect(t079.mismatchNotes).toContain("Fakeguy");

    // T080 Krizhevsky, Sutskever, & Totallyfake
    const t080 = classifyMatch(
      {
        ...baseParsed,
        title: "ImageNet classification with deep convolutional neural networks",
        authors: "Krizhevsky, A., Sutskever, I., & Totallyfake, Q.",
        year: 2012,
        venue: "NeurIPS",
        doi: null,
      },
      {
        ...baseCandidate,
        title: "ImageNet classification with deep convolutional neural networks",
        authors: ["Alex Krizhevsky", "Ilya Sutskever", "Geoffrey E. Hinton"],
        year: 2012,
        venue: "NeurIPS",
        doi: null,
      },
      false
    );
    expect(t080.status).toBe("mismatch");
    expect(t080.mismatchNotes).toContain("Totallyfake");

    // T077 Hinton only (3rd author) must NOT be verified
    const t077 = classifyMatch(
      { ...baseParsed, title: "Deep learning", authors: "Hinton, G.", year: 2015, doi: null },
      baseCandidate,
      false
    );
    expect(t077.status).not.toBe("verified");

    // T006 APA ellipsis subset matches cleanly
    const t006 = classifyMatch(
      {
        ...baseParsed,
        title: "Language models are few-shot learners",
        authors:
          "Brown, T., Mann, B., Ryder, N., Subbiah, M., Kaplan, J. D., Dhariwal, P., ... & Amodei, D.",
        year: 2020,
        venue: "NeurIPS",
        doi: null,
      },
      {
        ...baseCandidate,
        provider: "arxiv",
        title: "Language Models are Few-Shot Learners",
        authors: [
          "Tom B. Brown",
          "Benjamin Mann",
          "Nick Ryder",
          "Melanie Subbiah",
          "Jared Kaplan",
          "Prafulla Dhariwal",
          "Arvind Neelakantan",
          "Dario Amodei",
        ],
        year: 2020,
        venue: "arXiv",
        doi: null,
      },
      false
    );
    expect(t006.status).toBe("verified");

    // Crossref ALL-CAPS + diacritic + compound/particle surnames
    expect(
      classifyMatch(
        {
          ...baseParsed,
          title: "Molecular structure of nucleic acids",
          authors: "Watson, J. D., & Crick, F. H. C.",
          year: 1953,
          doi: "10.1038/171737a0",
        },
        {
          ...baseCandidate,
          title: "Molecular Structure of Nucleic Acids",
          authors: ["J. D. WATSON", "F. H. C. CRICK"],
          year: 1953,
          doi: "10.1038/171737a0",
        },
        true
      ).status
    ).toBe("verified");

    expect(
      classifyMatch(
        {
          ...baseParsed,
          title: "Visualizing data using t-SNE",
          authors: "van der Maaten, L., & Hinton, G.",
          year: 2008,
          doi: null,
        },
        {
          ...baseCandidate,
          title: "Visualizing Data using t-SNE",
          authors: ["Laurens van der Maaten", "Geoffrey Hinton"],
          year: 2008,
          venue: "Journal of Machine Learning Research",
          doi: null,
        },
        false
      ).status
    ).toBe("verified");
  });

  it("matches Cyrillic coauthors against Latin citations via transliteration (Degtereva 2023)", () => {
    const result = classifyMatch(
      {
        ...baseParsed,
        title: "Optical properties of basil leaves",
        authors: "Degtereva, A., Lamkin, I., Konoplev, G., & Gusev, K.",
        year: 2023,
        doi: "10.3390/photonics10121369",
      },
      {
        ...baseCandidate,
        provider: "openalex",
        title: "Optical properties of basil leaves",
        authors: [
          "Alena Degtereva",
          "Ламкин Иван Анатольевич",
          "Георгий Коноплев",
          "Константин Александрович Гусев",
        ],
        year: 2023,
        doi: "10.3390/photonics10121369",
      },
      true
    );
    expect(result.status).toBe("verified");
    expect(result.mismatchNotes).toBeNull();
  });

  it("classifies accessible web URLs and journal_registry records as verified, and matches org acronyms", () => {
    const webRes = classifyMatch(
      { ...baseParsed, sourceType: "web", doi: null, url: "https://soltech.com/blogs/blog/basil" },
      { ...baseCandidate, provider: "web", sourceType: "web", doi: null, url: "https://soltech.com/blogs/blog/basil" },
      false
    );
    expect(webRes).toEqual({ status: "verified", confidence: 0.9, mismatchNotes: null });

    const regRes = classifyMatch(
      { ...baseParsed, sourceType: "journal", doi: null },
      {
        ...baseCandidate,
        provider: "journal_registry",
        sourceType: "journal",
        doi: null,
        url: null,
        journalRegistryIssn: "0970-7077",
      },
      false
    );
    expect(regRes.status).toBe("verified");
    expect(regRes.confidence).toBe(0.8);
    expect(regRes.mismatchNotes).toContain("0970-7077");

    const orgRes = classifyMatch(
      { ...baseParsed, title: "Global health report", authors: "WHO", year: 2020, doi: null },
      {
        ...baseCandidate,
        title: "Global health report",
        authors: ["World Health Organization"],
        year: 2020,
        doi: null,
      },
      false
    );
    expect(orgRes.status).toBe("verified");

    const allCapsShort = evaluateAuthors("Ardelean, M., Ardelean, A., Don, I., Lobiuc, A.", [
      "Mirela ARDELEAN",
      "Aurel ARDELEAN",
      "Ioan DON",
      "Andrei LOBIUC",
    ]);
    expect(allCapsShort.hasMismatch).toBe(false);
  });
});
