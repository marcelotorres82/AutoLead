/**
 * Sites that republish ransomware/extortion groups' own claims (leak-site trackers).
 * A record found there is an allegation by a criminal group, never a confirmation,
 * whatever words the page uses. Pure module, no runtime imports.
 */
export const LEAK_SITE_TRACKER_DOMAINS = [
  "ransomware.live",
  "ransomlook.io",
  "ransomwatch.telemetry.ltd",
  "ransomfeed.it",
  "hackmanac.com",
  "darkfeed.io",
  "ransomwhe.re",
] as const;

export function isLeakSiteTrackerDomain(domain: string | null | undefined): boolean {
  if (!domain) return false;
  const host = domain.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  return LEAK_SITE_TRACKER_DOMAINS.some(
    (tracker) => host === tracker || host.endsWith(`.${tracker}`),
  );
}
