import "server-only";

import { and, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/db";
import { companies, intelligenceEvents } from "@/db/schema";
import { normalizeDomain, normalizeName } from "@/lib/domain";
import type {
  EventVerificationStatus,
  IntelligenceEventRecord,
  IntelligenceEventType,
} from "@/lib/intelligence-events";

export type IntelligenceEventView = IntelligenceEventRecord & {
  id: string;
  companyName?: string | null;
  companyIcpScore?: number | null;
};

async function resolveCompanyLink(
  organizationName: string,
  organizationDomain?: string | null,
): Promise<string | null> {
  if (!isDatabaseConfigured()) return null;
  const db = getDb();
  const normDomain = organizationDomain ? normalizeDomain(organizationDomain) : "";
  const normName = normalizeName(organizationName);
  if (!normDomain && !normName) return null;

  const conditions = [];
  if (normDomain) conditions.push(eq(companies.normalizedDomain, normDomain));
  if (normName) conditions.push(eq(companies.normalizedName, normName));

  const [match] = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(isNull(companies.deletedAt), or(...conditions)))
    .limit(1);

  return match?.id ?? null;
}

export async function upsertIntelligenceEvents(
  events: IntelligenceEventRecord[],
): Promise<{ inserted: number; updated: number; linkedCompanies: number }> {
  if (!isDatabaseConfigured() || !events.length) {
    return { inserted: 0, updated: 0, linkedCompanies: 0 };
  }
  const db = getDb();
  let inserted = 0;
  let updated = 0;
  let linkedCompanies = 0;

  for (const event of events) {
    const linkedCompanyId =
      event.companyId ??
      (await resolveCompanyLink(
        event.organizationName,
        event.organizationDomain,
      ));
    if (linkedCompanyId) linkedCompanies += 1;

    const [existing] = await db
      .select({ id: intelligenceEvents.id })
      .from(intelligenceEvents)
      .where(eq(intelligenceEvents.dedupeKey, event.dedupeKey))
      .limit(1);

    if (existing) {
      await db
        .update(intelligenceEvents)
        .set({
          companyId: linkedCompanyId ?? undefined,
          verificationStatus: event.verificationStatus,
          relevanceScore: event.relevanceScore,
          deadlineAt: event.deadlineAt ? new Date(event.deadlineAt) : null,
          lastVerifiedAt: new Date(event.lastVerifiedAt),
          metadata: event.metadata,
          updatedAt: new Date(),
        })
        .where(eq(intelligenceEvents.id, existing.id));
      updated += 1;
    } else {
      await db.insert(intelligenceEvents).values({
        eventType: event.eventType,
        dedupeKey: event.dedupeKey,
        companyId: linkedCompanyId,
        organizationName: event.organizationName,
        organizationDomain: event.organizationDomain ?? null,
        vertical: event.vertical ?? null,
        subsegment: event.subsegment ?? null,
        title: event.title,
        summary: event.summary,
        sourceName: event.sourceName,
        sourceUrl: event.sourceUrl,
        officialId: event.officialId ?? null,
        publishedAt: event.publishedAt ? new Date(event.publishedAt) : null,
        occurredAt: event.occurredAt ? new Date(event.occurredAt) : null,
        deadlineAt: event.deadlineAt ? new Date(event.deadlineAt) : null,
        collectedAt: new Date(event.collectedAt),
        lastVerifiedAt: new Date(event.lastVerifiedAt),
        verificationStatus: event.verificationStatus,
        relevanceScore: event.relevanceScore,
        recommendedSolution: event.recommendedSolution ?? null,
        estimatedValue:
          event.estimatedValue !== null && event.estimatedValue !== undefined
            ? String(event.estimatedValue)
            : null,
        metadata: event.metadata ?? {},
      });
      inserted += 1;
    }

    // Material new event updates existing account timestamp without creating a duplicate
    if (linkedCompanyId) {
      await db
        .update(companies)
        .set({ updatedAt: new Date() })
        .where(eq(companies.id, linkedCompanyId));
    }
  }

  return { inserted, updated, linkedCompanies };
}

export async function listIntelligenceEvents(options: {
  eventType?: IntelligenceEventType;
  verificationStatus?: EventVerificationStatus;
  vertical?: string;
  search?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<{ events: IntelligenceEventView[]; total: number }> {
  if (!isDatabaseConfigured()) return { events: [], total: 0 };
  const db = getDb();
  const limit = Math.min(100, Math.max(1, options.limit ?? 50));
  const offset = Math.max(0, options.offset ?? 0);

  const conditions = [];
  if (options.eventType) {
    conditions.push(eq(intelligenceEvents.eventType, options.eventType));
  }
  if (options.verificationStatus) {
    conditions.push(
      eq(intelligenceEvents.verificationStatus, options.verificationStatus),
    );
  }
  if (options.vertical && options.vertical !== "Todas") {
    conditions.push(eq(intelligenceEvents.vertical, options.vertical));
  }
  if (options.search?.trim()) {
    const pattern = `%${options.search.trim()}%`;
    conditions.push(
      or(
        ilike(intelligenceEvents.organizationName, pattern),
        ilike(intelligenceEvents.title, pattern),
        ilike(intelligenceEvents.officialId, pattern),
      ),
    );
  }

  const whereClause = conditions.length ? and(...conditions) : undefined;

  const [rows, countRows] = await Promise.all([
    db
      .select({
        event: intelligenceEvents,
        companyName: companies.name,
      })
      .from(intelligenceEvents)
      .leftJoin(companies, eq(intelligenceEvents.companyId, companies.id))
      .where(whereClause)
      .orderBy(
        desc(intelligenceEvents.publishedAt),
        desc(intelligenceEvents.collectedAt),
      )
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(intelligenceEvents)
      .where(whereClause),
  ]);

  const nowMs = Date.now();
  const mapped: IntelligenceEventView[] = rows.map(({ event, companyName }) => {
    // Never claim an RFP is still OPEN if deadline has passed since last verification
    let status = event.verificationStatus as EventVerificationStatus;
    if (
      event.eventType === "RFP" &&
      status === "OPEN" &&
      event.deadlineAt &&
      event.deadlineAt.getTime() < nowMs
    ) {
      status = "EXPIRED";
    }
    return {
      id: event.id,
      eventType: event.eventType as IntelligenceEventType,
      dedupeKey: event.dedupeKey,
      companyId: event.companyId,
      companyName: companyName ?? null,
      organizationName: event.organizationName,
      organizationDomain: event.organizationDomain,
      vertical: event.vertical,
      subsegment: event.subsegment,
      title: event.title,
      summary: event.summary,
      sourceName: event.sourceName,
      sourceUrl: event.sourceUrl,
      officialId: event.officialId,
      publishedAt: event.publishedAt?.toISOString() ?? null,
      occurredAt: event.occurredAt?.toISOString() ?? null,
      deadlineAt: event.deadlineAt?.toISOString() ?? null,
      collectedAt: event.collectedAt.toISOString(),
      lastVerifiedAt: event.lastVerifiedAt.toISOString(),
      verificationStatus: status,
      relevanceScore: event.relevanceScore,
      recommendedSolution: event.recommendedSolution,
      estimatedValue: event.estimatedValue ? Number(event.estimatedValue) : null,
      metadata: (event.metadata ?? {}) as Record<string, unknown>,
    };
  });

  return { events: mapped, total: countRows[0]?.count ?? 0 };
}
