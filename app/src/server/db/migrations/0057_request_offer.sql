-- Fail fast instead of queueing behind a long lock; every migration starts with these.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
SET LOCAL statement_timeout = '60s';--> statement-breakpoint
-- #340: the offer on a request, with its link for the parent, and «Оффер» in «Настройки». A new table and nullable columns.
CREATE TABLE "client_request_offer" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"teacher_id" uuid NOT NULL,
	"noticed" text,
	"level" text,
	"plan" text,
	"price" bigint,
	"price_note" text,
	"slots" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"link_generation" bigint DEFAULT 1 NOT NULL,
	"link_token_hash" text,
	"link_revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_request_offer_link_token_hash_unique" UNIQUE("link_token_hash")
);
--> statement-breakpoint
ALTER TABLE "teacher" ADD COLUMN "offer_price" bigint;--> statement-breakpoint
ALTER TABLE "teacher" ADD COLUMN "offer_price_note" text;--> statement-breakpoint
ALTER TABLE "teacher" ADD COLUMN "parent_contact" text;--> statement-breakpoint
ALTER TABLE "client_request_offer" ADD CONSTRAINT "client_request_offer_request_id_client_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."client_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_request_offer" ADD CONSTRAINT "client_request_offer_teacher_id_teacher_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."teacher"("id") ON DELETE no action ON UPDATE no action;