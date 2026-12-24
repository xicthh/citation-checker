import { describe, expect, it } from "vitest";
import {
  detectFormat,
  normalizeArxivId,
  normalizeDoi,
  normalizeIsbn,
  parseCitations,
} from "../src/lib/parser";

describe("citation parser", () => {
  it("normalizes DOIs, arXiv IDs, and ISBNs cleanly", () => {
    expect(normalizeDoi("https://doi.org/10.1038/NATURE14539.")).toBe("10.1038/nature14539");
    expect(normalizeDoi("doi:10.1145/1234.5678,")).toBe("10.1145/1234.5678");
    expect(normalizeDoi("10.1016/S0140-6736(19)31234-5.")).toBe("10.1016/s0140-6736(19)31234-5");
    expect(normalizeArxivId("https://arxiv.org/abs/1706.03762v7")).toBe("1706.03762");
    expect(normalizeArxivId("arXiv:2301.00001v2.")).toBe("2301.00001");
    expect(normalizeIsbn("978-0-13-468599-1")).toBe("9780134685991");
    expect(normalizeIsbn("0-201-63361-2")).toBe("0201633612");
    expect(normalizeIsbn("invalid")).toBeNull();
  });

  it("extracts Jinek science.1225829 and multi-dot/SICI/parenthesized DOIs cleanly", () => {
    const jinek =
      "Jinek, M., Chylinski, K., Fonfara, I., Hauer, M., Doudna, J. A., & Charpentier, E. (2012). A programmable dual-RNA-guided DNA endonuclease in adaptive bacterial immunity. Science, 337(6096), 816-821. https://doi.org/10.1126/science.1225829";
    const jinekRes = parseCitations(jinek, "auto");
    expect(jinekRes.citations).toHaveLength(1);
    expect(jinekRes.citations[0].doi).toBe("10.1126/science.1225829");
    expect(jinekRes.citations[0].url).toBe("https://doi.org/10.1126/science.1225829");

    const multiDot = [
      "Author, A. (2020). Study one. Cell. https://doi.org/10.1016/j.cell.2020.05.001.",
      "Author, B. (2019). Study two. ACM. doi:10.1145/3292500.3330701,",
      "Author, C. (2017). Preprint. https://doi.org/10.48550/arXiv.1706.03762;",
      "Author, D. (2012). Bracketed. <https://doi.org/10.1126/science.1225829>",
      "Author, E. (2012). Paren. (https://doi.org/10.1126/science.1225829)",
      "Author, F. (2012). Query. https://doi.org/10.1126/science.1225829?utm=1#top",
      "Author, G. (1998). SICI. 10.1002/(SICI)1097-0258(19980815)17:15<1661::AID-SIM968>3.0.CO;2-2",
    ].join("\n\n");
    const multiRes = parseCitations(multiDot, "auto");
    expect(multiRes.citations.map((c) => c.doi)).toEqual([
      "10.1016/j.cell.2020.05.001",
      "10.1145/3292500.3330701",
      "10.48550/arxiv.1706.03762",
      "10.1126/science.1225829",
      "10.1126/science.1225829",
      "10.1126/science.1225829",
      "10.1002/(sici)1097-0258(19980815)17:15<1661::aid-sim968>3.0.co;2-2",
    ]);

    const mdParen = "- [Lancet](https://doi.org/10.1016/S0140-6736(19)31234-5)";
    const mdParenRes = parseCitations(mdParen, "auto");
    expect(mdParenRes.citations[0].doi).toBe("10.1016/s0140-6736(19)31234-5");
    expect(mdParenRes.citations[0].url).toBe("https://doi.org/10.1016/S0140-6736(19)31234-5");

    const wrapped = `Paper one. https://doi.org/\n10.1126/science.1225829\n\nPaper two. https://doi.org/10.1038/nature14539`;
    const wrappedRes = parseCitations(wrapped, "auto");
    expect(wrappedRes.citations[0].doi).toBe("10.1126/science.1225829");
    expect(wrappedRes.citations[1].doi).toBe("10.1038/nature14539");
  });

  it("extracts DOIs with underscores and balanced parentheses before stripping markdown", () => {
    const raw =
      "Smith, J. (2020). _Clinical study_. *The Lancet*. https://doi.org/10.1016/S0140-6736(19)31234-5_rev";
    const result = parseCitations(raw, "auto");
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0].doi).toBe("10.1016/s0140-6736(19)31234-5_rev");
    expect(result.citations[0].rawText).toContain("_Clinical study_");

    const mdWrapped =
      "- Doe, A. (2021). *Paper title*. Journal. doi:10.1234/abc_def(1)2";
    const mdRes = parseCitations(mdWrapped, "auto");
    expect(mdRes.citations[0].doi).toBe("10.1234/abc_def(1)2");
  });

  it("parses BibTeX entries with nested braces, full metadata, DOIs, arXiv, PMID, and ISBN", () => {
    const bib = `
@article{vaswani2017,
  title = {{Attention} Is All You Need},
  author = {Vaswani, Ashish and Shazeer, Noam},
  year = {2017},
  eprint = {1706.03762},
  archivePrefix = {arXiv}
}

@article{lecun2015,
  title = {Deep learning},
  author = {LeCun, Yann and Bengio, Yoshua and Hinton, Geoffrey},
  journal = {Nature},
  volume = {521},
  number = {7553},
  pages = {436--444},
  year = {2015},
  doi = {10.1038/nature14539},
  pmid = {26017442}
}

@book{darwin1859,
  title = {On the Origin of Species},
  author = {Darwin, Charles},
  publisher = {John Murray},
  year = {1859},
  isbn = {978-0-14-043205-3}
}
`;
    const result = parseCitations(bib, "auto");
    expect(result.detectedFormat).toBe("bibtex");
    expect(result.citations).toHaveLength(3);

    expect(result.citations[0].title).toBe("Attention Is All You Need");
    expect(result.citations[0].arxivId).toBe("1706.03762");
    expect(result.citations[0].year).toBe(2017);

    expect(result.citations[1].doi).toBe("10.1038/nature14539");
    expect(result.citations[1].pmid).toBe("26017442");
    expect(result.citations[1].venue).toBe("Nature");
    expect(result.citations[1].volume).toBe("521");
    expect(result.citations[1].issue).toBe("7553");
    expect(result.citations[1].pages).toBe("436-444");

    expect(result.citations[2].sourceType).toBe("book");
    expect(result.citations[2].publisher).toBe("John Murray");
    expect(result.citations[2].year).toBe(1859);
    expect(result.citations[2].isbn).toBe("9780140432053");
  });

  it("handles unclosed braces in BibTeX without hanging", () => {
    const broken = `@article{oops, title = {Unclosed title, author = {Smith, John}, year = {2020}`;
    const result = parseCitations(broken, "bibtex");
    expect(result.detectedFormat).toBe("bibtex");
    expect(result.citations.length).toBeLessThanOrEqual(1);
  });

  it("parses RIS entries accurately", () => {
    const ris = `TY  - JOUR
AU  - LeCun, Yann
AU  - Bengio, Yoshua
TI  - Deep learning
JO  - Nature
PY  - 2015
VL  - 521
IS  - 7553
SP  - 436
EP  - 444
DO  - 10.1038/nature14539
ER  -

TY  - BOOK
AU  - Gamma, Erich
TI  - Design Patterns
PB  - Addison-Wesley
PY  - 1994
SN  - 978-0-201-63361-0
ER  -`;
    expect(detectFormat(ris)).toBe("ris");
    const result = parseCitations(ris, "auto");
    expect(result.detectedFormat).toBe("ris");
    expect(result.citations).toHaveLength(2);
    expect(result.citations[0].title).toBe("Deep learning");
    expect(result.citations[0].volume).toBe("521");
    expect(result.citations[0].issue).toBe("7553");
    expect(result.citations[0].pages).toBe("436-444");
    expect(result.citations[0].doi).toBe("10.1038/nature14539");
    expect(result.citations[1].sourceType).toBe("book");
    expect(result.citations[1].publisher).toBe("Addison-Wesley");
    expect(result.citations[1].isbn).toBe("9780201633610");
  });

  it("parses Markdown lists, extracts identifiers, and keeps IEEE [1] as text", () => {
    const md = `
- Smith, J. (2024). "Sample Paper Title". Journal. doi:10.1000/xyz123
- [Attention Paper](https://arxiv.org/abs/1706.03762)
- Biomedical check PMID:22745249
`;
    expect(detectFormat(md)).toBe("markdown");
    const result = parseCitations(md, "auto");
    expect(result.citations).toHaveLength(3);
    expect(result.citations[0].doi).toBe("10.1000/xyz123");
    expect(result.citations[0].title).toBe("Sample Paper Title");
    expect(result.citations[0].year).toBe(2024);
    expect(result.citations[1].arxivId).toBe("1706.03762");
    expect(result.citations[2].pmid).toBe("22745249");

    const ieee = `[1] Y. LeCun, "Deep learning," Nature, 2015.\n[2] A. Vaswani, "Attention is all you need," 2017.`;
    expect(detectFormat(ieee)).toBe("text");
    expect(parseCitations(ieee, "auto").detectedFormat).toBe("text");
  });

  it("parses pre-1900 years, access dates, and multi-line blank-line separated entries", () => {
    const text = `Darwin, C. (1859). On the origin of species.
John Murray.

World Health Organization. (2022). Mental health report.
https://www.who.int/example Retrieved March 4, 2024.`;
    const result = parseCitations(text, "auto");
    expect(result.citations).toHaveLength(2);
    expect(result.citations[0].year).toBe(1859);
    expect(result.citations[1].accessDate).toContain("March 4, 2024");
  });

  it("parses long 14-author APA citations without misidentifying authors as the title", () => {
    const raw =
      "D’Aquino, L., Cozzolino, R., Nardone, G., Borelli, G., Gambale, E., Sighicelli, M., Menegoni, P., Modarelli, G. C., Rimauro, J., Chianese, E., Nenna, G., Fasolino, T., D’Urso, G., & Montoro, P. (2023). Effects of White and Blue-Red Light on Growth and Metabolism of Basil Grown under Microcosm Conditions. Plants, 12(7), 1450. https://doi.org/10.3390/plants12071450";

    const result = parseCitations(raw, "auto");
    expect(result.citations).toHaveLength(1);
    const c = result.citations[0];
    expect(c.title).toBe(
      "Effects of White and Blue-Red Light on Growth and Metabolism of Basil Grown under Microcosm Conditions"
    );
    expect(c.authors).toContain("D'Aquino, L.");
    expect(c.authors).toContain("Modarelli, G. C.");
    expect(c.authors).toContain("Montoro, P");
    expect(c.year).toBe(2023);
    expect(c.doi).toBe("10.3390/plants12071450");
  });

  it("does not split inside double author initials when no parenthetical year is present", () => {
    const raw =
      "D'Aquino, L., Modarelli, G. C., & Montoro, P. Effects of White and Blue-Red Light on Basil. Plants, 2023.";
    const result = parseCitations(raw, "auto");
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0].title).toBe("Effects of White and Blue-Red Light on Basil");
    expect(result.citations[0].authors).toContain("Modarelli, G. C.");
  });

  it("strictly validates ISBN-10 and ISBN-13 checksums, characters, prefixes, and placeholders (#1)", () => {
    // Valid ISBN-10 (including trailing X) and ISBN-13
    expect(normalizeIsbn("0-8044-2957-X")).toBe("080442957X");
    expect(normalizeIsbn("0-262-03384-4")).toBe("0262033844");
    expect(normalizeIsbn("978-0-262-03561-3")).toBe("9780262035613");
    expect(normalizeIsbn("978-0-387-31073-2")).toBe("9780387310732");
    expect(normalizeIsbn("978-0-262-03924-6")).toBe("9780262039246");
    expect(normalizeIsbn("978-0-13-110362-7")).toBe("9780131103627");

    // Bad checksums, invalid chars, wrong prefixes
    expect(normalizeIsbn("978-0-201-89683-9")).toBeNull();
    expect(normalizeIsbn("978-0262035619")).toBeNull();
    expect(normalizeIsbn("0-201-63361-3")).toBeNull();
    expect(normalizeIsbn("1234567890123")).toBeNull();
    expect(normalizeIsbn("9770134685994")).toBeNull();
    expect(normalizeIsbn("978!0-13-468599-1")).toBeNull();
    expect(normalizeIsbn("XXXXXXXXXX")).toBeNull();

    // Repeated / zero / sequential placeholders (including mathematically valid checksums)
    expect(normalizeIsbn("0-000-00000-0")).toBeNull();
    expect(normalizeIsbn("1111111111")).toBeNull();
    expect(normalizeIsbn("123456789X")).toBeNull();
    expect(normalizeIsbn("1234567890")).toBeNull();
    expect(normalizeIsbn("978-0-00-000000-0")).toBeNull();
    expect(normalizeIsbn("9780000000002")).toBeNull();
    expect(normalizeIsbn("9781111111112")).toBeNull();
    expect(normalizeIsbn("978-1-11111-111-3")).toBeNull();
    expect(normalizeIsbn("978-1-23456-789-7")).toBeNull();
    expect(normalizeIsbn("9791234567896")).toBeNull();

    // Parser integration (P10, P84, P85, P96)
    expect(
      parseCitations(
        "Knuth, D. (1997). The Art of Computer Programming. Addison-Wesley. ISBN 978-0-201-89683-9",
        "auto"
      ).citations[0].isbn
    ).toBeNull();
    expect(
      parseCitations(
        "@incollection{k, author={Smith, J.}, title={A Chapter}, booktitle={Big Book}, year={2020}, isbn={0000000000}}",
        "auto"
      ).citations[0].isbn
    ).toBeNull();
    expect(
      parseCitations(
        "@article{k, author={Smith, J.}, title={XISBN}, year={2020}, isbn={XXXXXXXXXX}}",
        "auto"
      ).citations[0].isbn
    ).toBeNull();
    expect(
      parseCitations("Smith, J. (2020). Real paper. Journal. ISBN 1234567890123.", "auto")
        .citations[0].isbn
    ).toBeNull();
    const bareZeroIsbn = parseCitations("ISBN 978-0-00-000000-0", "auto").citations[0];
    expect(bareZeroIsbn.isbn).toBeNull();
    expect(bareZeroIsbn.title).toBeNull();
  });

  it("strips IDs before year/title extraction so arXiv YYMM and bare DOIs never pollute fields (#14, #15)", () => {
    const arxiv1 = parseCitations("arXiv:1706.03762", "auto").citations[0];
    expect(arxiv1.arxivId).toBe("1706.03762");
    expect(arxiv1.year).toBeNull();
    expect(arxiv1.title).toBeNull();

    const arxiv2 = parseCitations("arXiv:1810.04805v2", "auto").citations[0];
    expect(arxiv2.arxivId).toBe("1810.04805");
    expect(arxiv2.year).toBeNull();

    const arxivUrl = parseCitations("https://arxiv.org/abs/1706.03762", "auto").citations[0];
    expect(arxivUrl.arxivId).toBe("1706.03762");
    expect(arxivUrl.year).toBeNull();
    expect(arxivUrl.title).toBeNull();

    const p06 = parseCitations(
      "Vaswani et al. Attention is all you need. arXiv:1706.03762",
      "auto"
    ).citations[0];
    expect(p06.year).toBeNull();
    expect(p06.arxivId).toBe("1706.03762");
    expect(p06.title).toBe("Attention is all you need");

    const doiYear = parseCitations(
      "Smith, J. Study on systems. doi:10.1000/study-1999-abc",
      "auto"
    ).citations[0];
    expect(doiYear.year).toBeNull();
    expect(doiYear.doi).toBe("10.1000/study-1999-abc");

    const parenPreserved = parseCitations(
      "Smith, J. (2020). Study title. (arXiv:1706.03762)",
      "auto"
    ).citations[0];
    expect(parenPreserved.year).toBe(2020);
    expect(parenPreserved.arxivId).toBe("1706.03762");
    expect(parenPreserved.title).toBe("Study title");

    const bareDoi = parseCitations("10.1038/nature14539", "auto").citations[0];
    expect(bareDoi.doi).toBe("10.1038/nature14539");
    expect(bareDoi.title).toBeNull();
    expect(bareDoi.year).toBeNull();

    const bareDoiDot = parseCitations("10.1038/nature14539.", "auto").citations[0];
    expect(bareDoiDot.doi).toBe("10.1038/nature14539");
    expect(bareDoiDot.title).toBeNull();
  });

  it("infers Harvard web sourceType without breaking journal URL references (#21 T3-085)", () => {
    const harvardWeb = parseCitations(
      "Smith, J. (2020) 'Web guide', https://example.com/guide.",
      "auto"
    ).citations[0];
    expect(harvardWeb.sourceType).toBe("web");
    expect(harvardWeb.title).toBe("Web guide");
    expect(harvardWeb.url).toBe("https://example.com/guide");

    const p114 = parseCitations(
      "Smith, J. (2020). Paper. Journal. https://example.com/a",
      "auto"
    ).citations[0];
    expect(p114.sourceType).toBe("journal");

    const volJournalUrl = parseCitations(
      "Smith, J. (2020). Paper. Review, 5(2), 1-10. https://example.com/a",
      "auto"
    ).citations[0];
    expect(volJournalUrl.sourceType).toBe("journal");
    expect(volJournalUrl.volume).toBe("5");
    expect(volJournalUrl.issue).toBe("2");
    expect(volJournalUrl.pages).toBe("1-10");
  });

  it("extracts venue, volume, issue, and pages from plain-text citations across styles (#2/#3)", () => {
    const wakefield = parseCitations(
      "Wakefield, A. J., et al. (1998). Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. The Lancet, 351, 637-641.",
      "auto"
    ).citations[0];
    expect(wakefield.venue).toBe("The Lancet");
    expect(wakefield.volume).toBe("351");
    expect(wakefield.issue).toBeNull();
    expect(wakefield.pages).toBe("637-641");

    const wakefieldFull = parseCitations(
      "Wakefield, A. J. (1998). Title. The Lancet, 351(9103), 637-641. doi:10.1016/S0140-6736(97)11096-0",
      "auto"
    ).citations[0];
    expect(wakefieldFull.venue).toBe("The Lancet");
    expect(wakefieldFull.volume).toBe("351");
    expect(wakefieldFull.issue).toBe("9103");
    expect(wakefieldFull.pages).toBe("637-641");

    const taylor = parseCitations("Taylor, P. (2022). Editorial. Science.", "auto").citations[0];
    expect(taylor.venue).toBe("Science");
    expect(taylor.volume).toBeNull();

    const adams = parseCitations("Adams, T. (2017). Neural networks. MIT.", "auto").citations[0];
    expect(adams.venue).toBe("MIT");

    const anderson = parseCitations(
      "Anderson, K. (2021). Introduction. Journal of Science.",
      "auto"
    ).citations[0];
    expect(anderson.venue).toBe("Journal of Science");

    const ama = parseCitations(
      "LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521(7553):436-444. doi:10.1038/nature14539",
      "auto"
    ).citations[0];
    expect(ama.venue).toBe("Nature");
    expect(ama.volume).toBe("521");
    expect(ama.issue).toBe("7553");
    expect(ama.pages).toBe("436-444");

    const mla = parseCitations(
      'Smith, John. "A Study of Things." Journal of Stuff, vol. 5, no. 2, 2020, pp. 1-10.',
      "auto"
    ).citations[0];
    expect(mla.venue).toBe("Journal of Stuff");
    expect(mla.volume).toBe("5");
    expect(mla.issue).toBe("2");
    expect(mla.pages).toBe("1-10");

    const chicago = parseCitations(
      'LeCun, Yann. "Deep Learning." Nature 521, no. 7553 (2015): 436-444.',
      "auto"
    ).citations[0];
    expect(chicago.venue).toBe("Nature");
    expect(chicago.volume).toBe("521");
    expect(chicago.issue).toBe("7553");
    expect(chicago.pages).toBe("436-444");

    const ieee = parseCitations(
      '[1] J. Smith, "A study of things," Journal of Stuff, vol. 5, no. 2, pp. 1-10, 2020.',
      "auto"
    ).citations[0];
    expect(ieee.venue).toBe("Journal of Stuff");
    expect(ieee.volume).toBe("5");
    expect(ieee.issue).toBe("2");
    expect(ieee.pages).toBe("1-10");

    const noVenue = parseCitations("Smith, J. (2020). Deep learning.", "auto").citations[0];
    expect(noVenue.venue).toBeNull();
    expect(noVenue.volume).toBeNull();
    expect(noVenue.issue).toBeNull();
    expect(noVenue.pages).toBeNull();
  });

  it("keeps 10 blank-line-separated APA refs separate even with list markers or markdown links (#22)", () => {
    const batch = [
      "de Vries, J. (2020). Particle surnames in reference lists. Journal A, 1(1), 1-2.",
      "van der Berg, A., & d'Aquino, M. (2019). European names study. Journal B, 2(3), 4-5.",
      "1. Alpha, A. (2020). Numbered entry in batch. Journal C, 3(1), 6-7.",
      "World Health Organization. (2020). Global health estimates report. WHO Press.",
      "- Beta, B. (2021). Bullet entry in batch. Journal D, 4(2), 8-9.",
      "Gamma, C. (2022). Linked entry. [Source](https://example.org/gamma).",
      "Delta, D. (2020). Fifth plain entry. Journal E, 5(1), 10-12.",
      "Epsilon, E. (2019). Sixth plain entry. Journal F, 6(2), 13-15.",
      "Zeta, F. (2018). Seventh plain entry. Journal G, 7(1), 16-18.",
      "Eta, G. (2017). Eighth plain entry. Journal H, 8(3), 19-21.",
    ].join("\n\n");

    const res = parseCitations(batch, "auto");
    expect(res.citations).toHaveLength(10);
    expect(res.citations[3].title).toBe("Global health estimates report");
    expect(res.citations[3].authors).toBe("World Health Organization");
    expect(res.citations[9].title).toBe("Eighth plain entry");
  });

  it("handles BibTeX edge cases (P70, P71, P72, P73, P74, P76, P77, P68, P82)", () => {
    // P70: mid-line @word {brace} is not BibTeX
    const p70 = "Smith, J. (2020). Study on foo@bar {note}. Journal of Stuff, 1(1), 1-2.";
    expect(detectFormat(p70)).toBe("text");
    expect(parseCitations(p70, "auto").detectedFormat).toBe("text");

    // P71: paren-delimited BibTeX with nested parens inside values
    const p71 = `@article(smith2020,\n author={Smith, John},\n title={Paren delimited (BibTeX) test},\n year={2020},\n journal={J}\n)`;
    expect(detectFormat(p71)).toBe("bibtex");
    const p71Res = parseCitations(p71, "auto");
    expect(p71Res.citations).toHaveLength(1);
    expect(p71Res.citations[0].title).toBe("Paren delimited (BibTeX) test");
    expect(p71Res.citations[0].year).toBe(2020);
    expect(p71Res.citations[0].venue).toBe("J");

    // P72: nested LaTeX formatting commands
    const p72 = `@article{k, author={Smith, John}, title={\\textit{Foo \\textbf{bar}} baz}, year={2020}, journal={J}}`;
    expect(parseCitations(p72, "auto").citations[0].title).toBe("Foo bar baz");

    // P73: non-breaking space ~, escaped \&, and escaped literal \~
    const p73 = `@article{k, author={J.~Smith and M.\\&W. Doe}, title={Approx \\~50}, year={2020}, journal={J}}`;
    const p73Cite = parseCitations(p73, "auto").citations[0];
    expect(p73Cite.authors).toBe("J. Smith; M.&W. Doe");
    expect(p73Cite.title).toBe("Approx ~50");

    // P74: # concatenation and @string macro resolution
    const p74 = `@string{prefix = "Part "}\n@article{k, author={Smith, John}, title=prefix # "One" # " and Two", year={2020}, journal={J}}`;
    const p74Res = parseCitations(p74, "auto");
    expect(p74Res.citations).toHaveLength(1);
    expect(p74Res.citations[0].title).toBe("Part One and Two");

    // P82: @preamble/@comment/@string only -> 0 citations
    const p82 = `@preamble{"hi"}\n@comment{foo}\n@string{j="Journal"}`;
    expect(parseCitations(p82, "auto").citations).toHaveLength(0);

    // P76 / P77: escaped literal double quotes do not eat adjacent letters
    const p76 = `@article{k, author={Smith, John}, title={Escaped \\"quote\\" test}, year={2020}, journal={J}}`;
    expect(parseCitations(p76, "auto").citations[0].title).toBe('Escaped "quote" test');
    const p77 = `@article{k, author={Smith, John}, title="Quoted \\"inner\\" title", year={2020}, journal={J}}`;
    expect(parseCitations(p77, "auto").citations[0].title).toBe('Quoted "inner" title');

    // P68: mixed BibTeX + plain text in auto mode keeps both in order; explicit bibtex ignores plain text
    const p68 = `@article{a,author={Smith, John},title={One thing},year={2020}}\n\nJones, K. (2019). Another study. Journal of Other, 3(1), 5-9.`;
    const p68Auto = parseCitations(p68, "auto");
    expect(p68Auto.detectedFormat).toBe("bibtex");
    expect(p68Auto.citations).toHaveLength(2);
    expect(p68Auto.citations[0].title).toBe("One thing");
    expect(p68Auto.citations[1].title).toBe("Another study");
    expect(p68Auto.citations[1].position).toBe(1);
    expect(parseCitations(p68, "bibtex").citations).toHaveLength(1);
  });

  it("handles RIS without ER tag and lowercase RIS tags (P86, P89)", () => {
    const p86 = `TY  - JOUR\nAU  - Smith, John\nTI  - RIS without ER tag\nJO  - J Stuff\nPY  - 2020`;
    expect(detectFormat(p86)).toBe("ris");
    const p86Res = parseCitations(p86, "auto");
    expect(p86Res.citations).toHaveLength(1);
    expect(p86Res.citations[0].title).toBe("RIS without ER tag");

    // Lone TY line without another valid RIS tag stays text
    expect(detectFormat("TY - just a random line")).toBe("text");

    const p89 = `ty  - jour\nau  - Smith, John\nti  - Lowercase RIS tags\npy  - 2020\ner  - `;
    expect(detectFormat(p89)).toBe("ris");
    const p89Res = parseCitations(p89, "auto");
    expect(p89Res.citations).toHaveLength(1);
    expect(p89Res.citations[0].title).toBe("Lowercase RIS tags");
    expect(p89Res.citations[0].authors).toBe("Smith, John");
    expect(p89Res.citations[0].year).toBe(2020);
  });

  it("fixes line splitting, headings, wrapped lines, and punctuation-only input (P17, P19, P25, P43, P47, P103)", () => {
    // P103: bracketed [1] multi-line reference merges even in text format
    const p103 = `[1] Smith, J. (2020). Multi-line\nbracketed continuation. Journal, 1, 1-2.`;
    const p103Res = parseCitations(p103, "auto");
    expect(p103Res.detectedFormat).toBe("text");
    expect(p103Res.citations).toHaveLength(1);
    expect(p103Res.citations[0].rawText.startsWith("[1] ")).toBe(true);
    expect(p103Res.citations[0].title).toBe("Multi-line bracketed continuation");

    // P17: 3-line wrapped plain-text ref joins into 1
    const p17 = `Smith, J. (2020). A study of\nthings and more things. Journal of\nStuff, 5(2), 1-10.`;
    const p17Res = parseCitations(p17, "auto");
    expect(p17Res.citations).toHaveLength(1);
    expect(p17Res.citations[0].title).toBe("A study of things and more things");
    expect(p17Res.citations[0].venue).toBe("Journal of Stuff");

    // P19 / P47: newline-separated complete refs remain separate (including trailing-period DOIs)
    const p19 = `Smith, J. (2020). A study of things. Journal of Stuff, 5(2), 1-10.\nJones, K. (2019). Another study. Journal of Other, 3(1), 5-9.`;
    expect(parseCitations(p19, "auto").citations).toHaveLength(2);
    expect(parseCitations(p19.replace("\n", "\r\n"), "auto").citations).toHaveLength(2);
    const trailingPeriodDoi = `LeCun, Y. (2021). "Deep learning." Nature. doi:10.1038/nature14539.\nSmith, J. (2025). Another study. Journal. https://doi.org/10.9999/fake.citation.2025`;
    const trailingPeriodRes = parseCitations(trailingPeriodDoi, "auto");
    expect(trailingPeriodRes.citations).toHaveLength(2);
    expect(trailingPeriodRes.citations[0].doi).toBe("10.1038/nature14539");
    expect(trailingPeriodRes.citations[1].doi).toBe("10.9999/fake.citation.2025");
    const wrappedDotDoi = `Author, A. (2020). Study. https://doi.org/10.1016/j.cell.\n2020.05.001`;
    expect(parseCitations(wrappedDotDoi, "auto").citations[0].doi).toBe("10.1016/j.cell.2020.05.001");

    const mixedIeee = `[1] Y. LeCun, Y. Bengio, and G. Hinton, "Deep learning," Nature, vol. 521, pp. 436-444, 2015, doi:10.1038/nature14539.\nVaswani, A. & Shazeer, N. (2017). Attention Is All You Need. arXiv:1706.03762\n[3] J. Smith, "Sample," J, 2025.`;
    expect(parseCitations(mixedIeee, "auto").citations).toHaveLength(3);

    const p104 = `- First ref. Smith, J. (2020). Alpha. J.\n  continuation line.\n- Second ref. Doe, J. (2021). Beta. J.`;
    expect(parseCitations(p104, "auto").citations).toHaveLength(2);
    expect(parseCitations(p104, "auto").citations[0].rawText).toContain("continuation line.");

    // P25: standalone section headings stripped across branches
    for (const heading of [
      "References",
      "**References:**",
      "Bibliography:",
      "Works Cited",
      "Literature Cited",
      "Sources",
      "Cited Works",
    ]) {
      expect(
        parseCitations(
          `${heading}\nSmith, J. (2020). A study of things. Journal of Stuff, 5(2), 1-10.`,
          "auto"
        ).citations
      ).toHaveLength(1);
      expect(
        parseCitations(
          `${heading}\n\nSmith, J. (2020). One. Journal A.\n\nJones, K. (2019). Two. Journal B.`,
          "auto"
        ).citations
      ).toHaveLength(2);
      expect(
        parseCitations(`${heading}\n- Smith, J. (2020). One. Journal A.`, "auto").citations
      ).toHaveLength(1);
    }

    // P43: punctuation-only rejected; single letter, Arabic, CJK, emoji+text preserved
    expect(parseCitations("...,,,;;;", "auto").citations).toHaveLength(0);
    expect(parseCitations("x", "auto").citations).toHaveLength(1);
    expect(
      parseCitations("محمد، أ. (2020). دراسة الأشياء. مجلة العلوم، 5(2)، 1-10.", "auto").citations
    ).toHaveLength(1);
    expect(
      parseCitations("王, 伟. (2021). 研究. 期刊.", "auto").citations
    ).toHaveLength(1);
    expect(
      parseCitations("Smith, J. (2020). 🚀 Rocket science 🔬. Journal.", "auto").citations
    ).toHaveLength(1);
  });

  it("parses unparenthesized years, long paren dates, inline quotes, out-of-range years, and markdown links (P61, P98-P100, P102, P108, P109)", () => {
    // P98
    const p98 = parseCitations(
      "Smith, J. 2020. A study of things. J Stuff 5:2000-2010.",
      "auto"
    ).citations[0];
    expect(p98.title).toBe("A study of things");
    expect(p98.year).toBe(2020);
    expect(p98.venue).toBe("J Stuff");
    expect(p98.volume).toBe("5");
    expect(p98.pages).toBe("2000-2010");

    // P99
    const p99 = parseCitations(
      "Smith, J. (2020, May 15 - revised June 20, 2021). Long paren date. Journal of Stuff.",
      "auto"
    ).citations[0];
    expect(p99.year).toBe(2020);
    expect(p99.title).toBe("Long paren date");

    // P100: inline quoted phrase must not replace full title
    const p100 = parseCitations(
      'Doe, J. (2020). A study on "big data" in healthcare. Journal of AI, 1(2), 3-4.',
      "auto"
    ).citations[0];
    expect(p100.title).toBe('A study on "big data" in healthcare');
    expect(p100.authors).toBe("Doe, J");

    const p100Lead = parseCitations(
      'Doe, J. (2020). "Big data" in healthcare. Journal of AI, 1(2), 3-4.',
      "auto"
    ).citations[0];
    expect(p100Lead.title).toBe('"Big data" in healthcare');

    // P111: curly quotes inside title stay intact
    const p111 = parseCitations(
      "Smith, J. (2020). Paper with curly quotes \u201cHello World\u201d. Journal.",
      "auto"
    ).citations[0];
    expect(p111.title).toBe('Paper with curly quotes "Hello World"');

    // P61, P108, P109: numeric / out-of-range paren year skipped without corrupting title/year
    const p61 = parseCitations(
      "Smith, J. (12345). A study of things. Journal of Stuff.",
      "auto"
    ).citations[0];
    expect(p61.year).toBeNull();
    expect(p61.title).toBe("A study of things");

    const p108 = parseCitations(
      "Smith, J. (1399). Pre-Gutenberg study. Scriptorium.",
      "auto"
    ).citations[0];
    expect(p108.year).toBeNull();
    expect(p108.title).toBe("Pre-Gutenberg study");

    const p109 = parseCitations(
      "Smith, J. (2100). Far future study. Mars Journal.",
      "auto"
    ).citations[0];
    expect(p109.year).toBeNull();
    expect(p109.title).toBe("Far future study");

    // P102: markdown link with "<title> by <author> (<year>)." never sets title to "(2020)"
    const p102 = parseCitations(
      "[A great study](https://example.com/a_(b)) by Smith, J. (2020).",
      "auto"
    ).citations[0];
    expect(p102.title).toBe("A great study");
    expect(p102.authors).toBe("Smith, J");
    expect(p102.year).toBe(2020);
  });
});
