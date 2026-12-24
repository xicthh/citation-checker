// Shared organization/corporate author heuristics (leaf module — no internal imports).

const ORG_KEYWORDS_RE =
  /\b(?:organization|organisation|institute|institution|university|college|department|ministry|administration|agency|association|society|commission|committee|council|foundation|federation|corporation|company|inc|ltd|llc|corp|group|center|centre|extension|technologies|technology|laboratory|laboratories|labs|bureau|authority|board|office|service|services|division|program|programme|project|network|consortium|coalition|alliance|academy|press|library|hospital|clinic|national|international|world|united|american|european|global|federal|state|public|health|food|drug|safety|security|science|hydroponics|supply|agriculture|environmental|protection|research|studies|policy|center|trust|bank|fund|forum|union|clinic|system|systems|media|news|foundation|team|staff|editors?|editorial)\b/i;

const KNOWN_PERSONAL_SURNAME_PARTICLES = new Set([
  "de",
  "del",
  "della",
  "der",
  "den",
  "di",
  "da",
  "dos",
  "das",
  "du",
  "la",
  "le",
  "van",
  "von",
  "al",
  "el",
  "st",
  "ter",
  "ten",
]);

/**
 * Checks whether a single author prefix starts with an inverted personal surname ("Smith, J." or "Smith, John").
 */
export function startsWithInvertedSurname(prefix: string): boolean {
  const trimmed = prefix.trim();
  if (!trimmed) return false;
  return /^(?:(?:de|del|della|der|den|di|da|dos|das|du|la|le|van|von|al|el|st)\s+)*[\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}][\p{L}'’-]+)?,\s+[\p{Lu}]/u.test(
    trimmed
  );
}

/**
 * Returns true if the author string looks like an organization/corporate author rather than a personal name.
 */
export function isLikelyOrganizationName(raw: string): boolean {
  const cleaned = raw
    .trim()
    .replace(/[,.\s]+$/, "")
    .trim();
  if (!cleaned) return false;

  // Inverted personal name ("Last, First" or "Last, F. M.")
  if (cleaned.includes(",")) {
    // Allow rare orgs like "Department of Health, Education, and Welfare" if it clearly has org keywords and no initials
    if (!/\b[A-Z]\.(?:\s|$)/.test(cleaned) && ORG_KEYWORDS_RE.test(cleaned)) {
      const firstPart = cleaned.split(",")[0]?.trim() ?? "";
      if (/\s/.test(firstPart) && ORG_KEYWORDS_RE.test(firstPart)) {
        return true;
      }
    }
    return false;
  }

  // Must contain at least two letters
  if (!/\p{L}.*\p{L}/u.test(cleaned)) return false;

  const words = cleaned.split(/\s+/).filter(Boolean);

  // Single word (e.g., "Soltech", "Nitsan", "WHO", "FDA", "NASA", "UNESCO")
  if (words.length === 1) return true;

  // Explicit initial pattern indicates a personal name (e.g., "J. Smith", "John A. Smith")
  const hasPersonalInitial = words.some((w) => /^[A-ZÀ-Ÿ]\.$/.test(w));
  if (hasPersonalInitial) return false;

  // PubMed "Surname Initials" format (e.g., "Jinek M", "Modarelli GC")
  const lastWord = words[words.length - 1];
  const leading = words.slice(0, -1).join(" ");
  if (
    /^[A-Z]{1,3}$/.test(lastWord) &&
    /[a-zà-ÿ]/.test(leading) &&
    !ORG_KEYWORDS_RE.test(leading)
  ) {
    return false;
  }

  // Starts with an all-caps acronym (2-8 chars) followed by more words (e.g., "UMN Extension", "USDA Economic Research Service")
  if (/^[A-Z]{2,8}$/.test(words[0]) && words.length >= 2) {
    return true;
  }

  // Contains an organizational keyword
  if (ORG_KEYWORDS_RE.test(cleaned)) return true;

  // Contains "&", "and", "of", "for", "on", or "the" joining capitalized words (e.g. "Doctors Without Borders", "Food & Drug")
  if (words.length >= 3 && words.some((w) => /^(?:&|and|of|for|on|the|in)$/i.test(w))) {
    return true;
  }

  // Contains "&" without personal initials (e.g., "H2G Supply", "Procter & Gamble")
  if (cleaned.includes("&")) return true;

  // Contains digits (e.g. "H2G Supply", "3M")
  if (/\d/.test(cleaned)) return true;

  // 4+ plain Title-Case words with no personal particles/initials -> likely org (e.g., "World Health Org")
  if (words.length >= 4) {
    const hasSurnameParticle = words
      .slice(1, -1)
      .some((w) => KNOWN_PERSONAL_SURNAME_PARTICLES.has(w.toLowerCase()));
    if (!hasSurnameParticle) return true;
  }

  return false;
}

/**
 * Returns true if the author prefix looks like an uninverted personal name (e.g. "John Smith", "J. A. Smith")
 * that should trigger an inversion formatting warning in APA/MLA/Chicago/Harvard.
 */
export function looksLikeUninvertedPersonalName(prefix: string): boolean {
  const trimmed = prefix
    .trim()
    .replace(/[,.\s]+$/, "")
    .trim();
  if (!trimmed) return false;
  if (startsWithInvertedSurname(trimmed)) return false;
  if (isLikelyOrganizationName(trimmed)) return false;

  // Split multi-author prefix on common separators and inspect the first author
  const firstAuthor = trimmed
    .split(/\s*(?:;|,\s*(?:&|and)\b|\s+&\s+|\s+and\s+)\s*/i)[0]
    ?.trim();
  if (!firstAuthor) return false;
  if (startsWithInvertedSurname(firstAuthor)) return false;
  if (isLikelyOrganizationName(firstAuthor)) return false;

  const words = firstAuthor.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 4) return false;

  // Explicit initial (e.g., "J. Smith", "J. A. Smith", "John A. Smith")
  if (words.some((w) => /^[A-ZÀ-Ÿ]\.?$/.test(w))) {
    return true;
  }

  // Two or three plain capitalized personal name words (e.g., "John Smith", "Mary Jane Watson", "Jan van der Berg")
  const firstWord = words[0];
  const lastWord = words[words.length - 1];
  return /^\p{Lu}[\p{L}'’-]+$/u.test(firstWord) && /^\p{Lu}[\p{L}'’-]+$/u.test(lastWord);
}
