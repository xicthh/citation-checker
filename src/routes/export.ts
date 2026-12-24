import { Hono } from "hono";
import { getAuditRun } from "../lib/db";
import { resolveWebOwner } from "../lib/session";
import { buildCorrectedReferenceList, parseCitationStyle } from "../lib/styleChecker";
import type { AppEnv, CitationStyle, ReferenceListFormat, SortMode } from "../types";

function safeFilename(title: string, ext: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "citation-audit"}.${ext}`;
}

type DownloadableFormat = Exclude<ReferenceListFormat, "html">;

const REFERENCE_EXPORT_META: Record<DownloadableFormat, { ext: string; contentType: string }> = {
  text: { ext: "txt", contentType: "text/plain; charset=utf-8" },
  markdown: { ext: "md", contentType: "text/markdown; charset=utf-8" },
  bibtex: { ext: "bib", contentType: "application/x-bibtex; charset=utf-8" },
  ris: { ext: "ris", contentType: "application/x-research-info-systems; charset=utf-8" },
  rtf: { ext: "rtf", contentType: "application/rtf; charset=utf-8" },
};

const VALID_SORT_MODES: readonly SortMode[] = ["auto", "alpha", "original"];

function isDownloadableFormat(value: string): value is DownloadableFormat {
  return Object.hasOwn(REFERENCE_EXPORT_META, value);
}

function parseSortMode(input: string | undefined): SortMode | null {
  if (input === undefined) return "auto";
  const normalized = input.trim().toLowerCase();
  return (VALID_SORT_MODES as readonly string[]).includes(normalized)
    ? (normalized as SortMode)
    : null;
}

export function createExportRoute(appEnv: AppEnv): Hono {
  const route = new Hono();

  route.get("/:id/export", async (c) => {
    const id = c.req.param("id");
    const rawFormat = c.req.query("format");
    const format = rawFormat === undefined ? "text" : rawFormat.trim().toLowerCase();

    if (!isDownloadableFormat(format)) {
      return c.json(
        {
          error: "Unsupported export format. Use text, markdown, bibtex, ris, or rtf.",
        },
        400
      );
    }

    const sort = parseSortMode(c.req.query("sort"));
    if (!sort) {
      return c.json({ error: "Unsupported sort mode. Use auto, alpha, or original." }, 400);
    }

    const styleParam = c.req.query("style");
    let requestedStyle: CitationStyle | null = null;
    if (styleParam !== undefined) {
      requestedStyle = parseCitationStyle(styleParam);
      if (!requestedStyle) {
        return c.json(
          { error: "Unsupported citation style. Use apa, mla, chicago, ieee, ama, or harvard." },
          400
        );
      }
    }

    const { ownerId, setCookieHeader } = await resolveWebOwner(c.req.raw);
    const detail = await getAuditRun(appEnv.DB, id, ownerId);
    if (setCookieHeader) c.header("Set-Cookie", setCookieHeader, { append: true });
    if (!detail) {
      return c.json({ error: "Audit run not found." }, 404);
    }

    const style = requestedStyle ?? detail.run.citationStyle;
    const meta = REFERENCE_EXPORT_META[format];
    const result = buildCorrectedReferenceList(detail.citations, style, format, {
      sort,
      excludeDuplicates: true,
    });
    const filename = safeFilename(`${detail.run.title}-references`, meta.ext);

    return new Response(result.text, {
      headers: {
        "Content-Type": meta.contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  });

  return route;
}
