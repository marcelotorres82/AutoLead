/**
 * Trigger-first prioritisation for the daily lead queue.
 *
 * A "trigger" is a dated public event linked to an account (confirmed cyber
 * incident, open RFP, alleged leak-site claim). It explains "why now" with a
 * date and a source, and gives a bounded ranking boost. It never bypasses the
 * existing gates (ICP >= 50, financial evidence, vertical taxonomy): it only
 * reorders accounts that already passed them.
 *
 * Pure module: no I/O and no runtime imports, so it is easy to test.
 */

export const TRIGGER_WINDOW_DAYS = 45;
export const TRIGGER_FULL_WEIGHT_DAYS = 14;

export type TriggerEventInput = {
  eventType: string; // CYBER_INCIDENT | RFP | BUYING_SIGNAL
  verificationStatus: string; // VERIFIED | ALLEGED | UNVERIFIED | OPEN | CLOSED | EXPIRED
  title: string;
  sourceName: string;
  sourceUrl: string;
  publishedAt: Date | string | null;
  occurredAt: Date | string | null;
  deadlineAt: Date | string | null;
};

export type TriggerKind =
  | "CONFIRMED_INCIDENT"
  | "OPEN_RFP"
  | "BUYING_SIGNAL"
  | "ALLEGED_INCIDENT";

export type TriggerSignal = {
  kind: TriggerKind;
  title: string;
  sourceName: string;
  sourceUrl: string;
  eventDate: string; // ISO
  deadlineAt: string | null;
  ageDays: number;
  boost: number;
  whyNow: string;
};

/** Base boost per kind. ALLEGED stays small: a criminal group's claim is not a fact. */
const BASE_BOOST: Record<TriggerKind, number> = {
  CONFIRMED_INCIDENT: 15,
  OPEN_RFP: 12,
  BUYING_SIGNAL: 8,
  ALLEGED_INCIDENT: 5,
};

const DAY_MS = 86_400_000;

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function classifyTrigger(
  event: Pick<TriggerEventInput, "eventType" | "verificationStatus" | "deadlineAt">,
  now: Date,
): TriggerKind | null {
  const status = event.verificationStatus.toUpperCase();
  if (event.eventType === "CYBER_INCIDENT") {
    if (status === "VERIFIED") return "CONFIRMED_INCIDENT";
    if (status === "ALLEGED") return "ALLEGED_INCIDENT";
    return null; // an unverified headline alone does not justify outreach
  }
  if (event.eventType === "RFP") {
    if (status !== "OPEN") return null;
    const deadline = toDate(event.deadlineAt);
    if (deadline && deadline.getTime() < now.getTime()) return null;
    return "OPEN_RFP";
  }
  if (event.eventType === "BUYING_SIGNAL") {
    return status === "VERIFIED" ? "BUYING_SIGNAL" : null;
  }
  return null;
}

export function formatDateBr(value: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(value);
}

function shortTitle(title: string, max = 140): string {
  const clean = title.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function formatTriggerWhyNow(input: {
  kind: TriggerKind;
  title: string;
  sourceName: string;
  eventDate: Date;
  deadlineAt: Date | null;
}): string {
  const date = formatDateBr(input.eventDate);
  const title = shortTitle(input.title);
  const source = `(fonte: ${input.sourceName})`;
  switch (input.kind) {
    case "CONFIRMED_INCIDENT":
      return `Incidente confirmado em ${date}: ${title} ${source}`;
    case "ALLEGED_INCIDENT":
      return `Alegado, sem confirmação oficial, em ${date}: ${title} ${source}`;
    case "OPEN_RFP":
      return input.deadlineAt
        ? `Licitação aberta até ${formatDateBr(input.deadlineAt)} (publicada em ${date}): ${title} ${source}`
        : `Licitação aberta publicada em ${date}: ${title} ${source}`;
    case "BUYING_SIGNAL":
      return `Sinal de compra em ${date}: ${title} ${source}`;
  }
}

/** Builds the signal for one event, or null when it is stale, closed or unverified. */
export function buildTriggerSignal(
  event: TriggerEventInput,
  now: Date,
): TriggerSignal | null {
  const kind = classifyTrigger(event, now);
  if (!kind) return null;
  const eventDate = toDate(event.occurredAt) ?? toDate(event.publishedAt);
  if (!eventDate) return null; // no date, no "why now"
  const ageDays = Math.floor((now.getTime() - eventDate.getTime()) / DAY_MS);
  if (ageDays < 0 || ageDays > TRIGGER_WINDOW_DAYS) return null;
  const base = BASE_BOOST[kind];
  const boost = ageDays <= TRIGGER_FULL_WEIGHT_DAYS ? base : Math.ceil(base / 2);
  const deadline = toDate(event.deadlineAt);
  return {
    kind,
    title: event.title,
    sourceName: event.sourceName,
    sourceUrl: event.sourceUrl,
    eventDate: eventDate.toISOString(),
    deadlineAt: deadline ? deadline.toISOString() : null,
    ageDays,
    boost,
    whyNow: formatTriggerWhyNow({
      kind,
      title: event.title,
      sourceName: event.sourceName,
      eventDate,
      deadlineAt: deadline,
    }),
  };
}

/** Picks the strongest recent trigger: highest boost, then most recent. */
export function selectBestTrigger(
  events: TriggerEventInput[],
  now: Date,
): TriggerSignal | null {
  let best: TriggerSignal | null = null;
  for (const event of events) {
    const signal = buildTriggerSignal(event, now);
    if (!signal) continue;
    if (
      !best ||
      signal.boost > best.boost ||
      (signal.boost === best.boost && signal.ageDays < best.ageDays)
    ) {
      best = signal;
    }
  }
  return best;
}

export type RankableCandidate = {
  companyId: string;
  opportunityScore: number;
  confidenceScore: number;
};

/**
 * Reorders already-qualified candidates by opportunity + trigger boost (capped at 100).
 * Ties keep confidence order. Candidates without a trigger keep their score.
 */
export function rankByTrigger<T extends RankableCandidate>(
  candidates: T[],
  triggers: Map<string, TriggerSignal>,
): Array<T & { trigger: TriggerSignal | null; priorityScore: number }> {
  const scored = candidates.map((candidate, index) => {
    const trigger = triggers.get(candidate.companyId) ?? null;
    const priorityScore = Math.min(
      100,
      candidate.opportunityScore + (trigger?.boost ?? 0),
    );
    return { item: { ...candidate, trigger, priorityScore }, index };
  });
  scored.sort(
    (a, b) =>
      b.item.priorityScore - a.item.priorityScore ||
      b.item.confidenceScore - a.item.confidenceScore ||
      a.index - b.index,
  );
  return scored.map((entry) => entry.item);
}

/** Prefers the dated, sourced trigger; keeps the research "why now" as context. */
export function mergeWhyNow(
  trigger: TriggerSignal | null,
  researchWhyNow: string | null | undefined,
  maxLength = 600,
): string | undefined {
  const parts = [trigger?.whyNow, researchWhyNow?.trim()].filter(
    (part): part is string => Boolean(part),
  );
  if (!parts.length) return undefined;
  const merged = parts.join(" | ");
  return merged.length > maxLength ? `${merged.slice(0, maxLength - 1)}…` : merged;
}
