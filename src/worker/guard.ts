// Input validation for public audit requests.

const PRIVATE_V4 = [
  /^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^22[4-9]\./, /^2[3-5]\d\./,
];

/** Returns a normalised URL or an error message. Blocks private, local and non-web targets. */
export function checkUrl(input: string): { ok: true; url: string } | { ok: false; error: string } {
  let u: URL;
  try {
    u = new URL(input.trim().match(/^https?:\/\//i) ? input.trim() : `https://${input.trim()}`);
  } catch {
    return { ok: false, error: "That is not a valid URL." };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "Only http and https pages can be audited." };
  if (u.username || u.password) return { ok: false, error: "URLs with credentials are not allowed." };
  if (u.port && u.port !== "80" && u.port !== "443") return { ok: false, error: "Only standard web ports are allowed." };
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h.includes(".") || h === "localhost" || /\.(localhost|local|internal|lan|home|corp|test|invalid)$/.test(h)) {
    return { ok: false, error: "Private and local hosts cannot be audited." };
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) && PRIVATE_V4.some((r) => r.test(h))) return { ok: false, error: "Private IP addresses cannot be audited." };
  if (h.includes(":") && (/^(::1?|fc|fd|fe80|::ffff:)/.test(h))) return { ok: false, error: "Private IP addresses cannot be audited." };
  u.hash = "";
  return { ok: true, url: u.toString() };
}

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
