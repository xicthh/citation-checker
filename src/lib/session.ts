const SESSION_COOKIE_NAME = "cc_session";
const SESSION_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 1 year

function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      const value = rest.join("=").trim();
      return value || null;
    }
  }
  return null;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

export async function resolveWebOwner(request: Request): Promise<{
  ownerId: string;
  setCookieHeader: string | null;
}> {
  const existing = parseCookieValue(request.headers.get("Cookie"), SESSION_COOKIE_NAME);
  if (existing && /^[a-f0-9]{64}$/i.test(existing)) {
    return {
      ownerId: `web:${await sha256Hex(existing)}`,
      setCookieHeader: null,
    };
  }

  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  const rawToken = bytesToHex(randomBytes);
  const isHttps = new URL(request.url).protocol === "https:";
  const secureFlag = isHttps ? "; Secure" : "";

  return {
    ownerId: `web:${await sha256Hex(rawToken)}`,
    setCookieHeader: `${SESSION_COOKIE_NAME}=${rawToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${secureFlag}`,
  };
}
