CREATE TABLE "hint_companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"sources" text[] DEFAULT '{}'::text[] NOT NULL,
	"origin" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"next_resolve_at" timestamp with time zone,
	"company_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hint_companies" ADD CONSTRAINT "hint_companies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hint_companies_name_key_uq" ON "hint_companies" USING btree ("name_key");--> statement-breakpoint
CREATE INDEX "hint_companies_status_next_idx" ON "hint_companies" USING btree ("status","next_resolve_at");