/**
 * Parses a list of accounts to keep out of the daily queue (already worked,
 * event clients, current customers). One account per line: a name or a domain.
 * Blank lines and lines starting with # are ignored. Pure module.
 */

export type ExclusionEntry = {
  raw: string;
  kind: "domain" | "name";
};

const DOMAIN_PATTERN = /^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/.*)?$/i;

export function parseExclusionList(text: string): ExclusionEntry[] {
  const seen = new Set<string>();
  const entries: ExclusionEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const raw = line.replace(/\s+/g, " ").trim();
    if (!raw || raw.startsWith("#")) continue;
    const key = raw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ raw, kind: DOMAIN_PATTERN.test(raw) ? "domain" : "name" });
  }
  return entries;
}

export const DEFAULT_EXCLUSION_DAYS = 180;

/** Returns YYYY-MM-DD: the given date when valid, otherwise today + DEFAULT_EXCLUSION_DAYS. */
export function resolveExclusionUntil(
  requested: string | undefined,
  today: string,
): string {
  if (requested !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(requested)) {
      throw new Error(`Data inválida para --until: ${requested} (use AAAA-MM-DD).`);
    }
    const parsed = new Date(`${requested}T12:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== requested) {
      throw new Error(`Data inválida para --until: ${requested}.`);
    }
    if (requested <= today) {
      throw new Error(`--until precisa ser depois de hoje (${today}).`);
    }
    return requested;
  }
  const base = new Date(`${today}T12:00:00Z`);
  return new Date(base.getTime() + DEFAULT_EXCLUSION_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
