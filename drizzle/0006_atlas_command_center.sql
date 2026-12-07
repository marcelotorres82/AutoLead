ALTER TABLE "opportunity_scores" ADD COLUMN IF NOT EXISTS "purchase_fit_score" integer;--> statement-breakpoint
ALTER TABLE "opportunity_scores" ADD COLUMN IF NOT EXISTS "purchase_fit_version" text;--> statement-breakpoint
ALTER TABLE "opportunity_scores" ADD COLUMN IF NOT EXISTS "has_financial_evidence" boolean;--> statement-breakpoint
ALTER TABLE "opportunity_scores" ADD COLUMN IF NOT EXISTS "purchase_fit_breakdown" jsonb;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "intelligence_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "event_type" text NOT NULL,
  "dedupe_key" text NOT NULL,
  "company_id" uuid REFERENCES "public"."companies"("id") ON DELETE set null ON UPDATE no action,
  "organization_name" text NOT NULL,
  "organization_domain" text,
  "vertical" text,
  "subsegment" text,
  "title" text NOT NULL,
  "summary" text NOT NULL,
  "source_name" text NOT NULL,
  "source_url" text NOT NULL,
  "official_id" text,
  "published_at" timestamp with time zone,
  "occurred_at" timestamp with time zone,
  "deadline_at" timestamp with time zone,
  "collected_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_verified_at" timestamp with time zone DEFAULT now() NOT NULL,
  "verification_status" text DEFAULT 'UNVERIFIED' NOT NULL,
  "relevance_score" integer DEFAULT 0 NOT NULL,
  "recommended_solution" "solution",
  "estimated_value" numeric(16, 2),
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "intelligence_events_dedupe_uq" ON "intelligence_events" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "intelligence_events_type_idx" ON "intelligence_events" USING btree ("event_type","collected_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "intelligence_events_company_idx" ON "intelligence_events" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "intelligence_events_deadline_idx" ON "intelligence_events" USING btree ("deadline_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "agent_controls" (
  "agent_name" text PRIMARY KEY NOT NULL,
  "paused" boolean DEFAULT false NOT NULL,
  "schedule_cron" text,
  "last_run_at" timestamp with time zone,
  "next_run_at" timestamp with time zone,
  "last_status" text DEFAULT 'idle' NOT NULL,
  "last_error" text,
  "last_duration_ms" integer,
  "last_result_count" integer DEFAULT 0,
  "daily_search_quota" integer DEFAULT 48 NOT NULL,
  "daily_ai_quota" integer DEFAULT 12 NOT NULL,
  "monthly_budget_usd" numeric(10, 2) DEFAULT '25.00' NOT NULL,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "agent_tasks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "agent_name" text NOT NULL,
  "task_type" text NOT NULL,
  "status" text DEFAULT 'QUEUED' NOT NULL,
  "priority" integer DEFAULT 5 NOT NULL,
  "idempotency_key" text NOT NULL,
  "dry_run" boolean DEFAULT false NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "max_attempts" integer DEFAULT 3 NOT NULL,
  "lease_owner" text,
  "lease_expires_at" timestamp with time zone,
  "checkpoint" jsonb,
  "input" jsonb,
  "output" jsonb,
  "search_count" integer DEFAULT 0 NOT NULL,
  "ai_call_count" integer DEFAULT 0 NOT NULL,
  "estimated_cost" numeric(12, 6) DEFAULT '0' NOT NULL,
  "duration_ms" integer,
  "error_message" text,
  "scheduled_for" timestamp with time zone DEFAULT now() NOT NULL,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_tasks_idempotency_uq" ON "agent_tasks" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_tasks_agent_status_idx" ON "agent_tasks" USING btree ("agent_name","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_tasks_scheduled_idx" ON "agent_tasks" USING btree ("scheduled_for");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "company_feedback" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action,
  "rating" text NOT NULL,
  "reason" text,
  "source" text DEFAULT 'WEB' NOT NULL,
  "actor" text DEFAULT 'admin' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_feedback_company_idx" ON "company_feedback" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_feedback_rating_idx" ON "company_feedback" USING btree ("rating");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "telegram_notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dedupe_key" text NOT NULL,
  "chat_id" text NOT NULL,
  "category" text NOT NULL,
  "payload" jsonb,
  "status" text DEFAULT 'PENDING' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "sent_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "telegram_notifications_dedupe_uq" ON "telegram_notifications" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "telegram_notifications_status_idx" ON "telegram_notifications" USING btree ("status","created_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "engineering_backlog" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "title" text NOT NULL,
  "category" text DEFAULT 'reliability' NOT NULL,
  "severity" text DEFAULT 'medium' NOT NULL,
  "status" text DEFAULT 'OPEN' NOT NULL,
  "source_error" text,
  "pr_url" text,
  "ci_status" text,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "engineering_backlog_status_idx" ON "engineering_backlog" USING btree ("status","created_at");
