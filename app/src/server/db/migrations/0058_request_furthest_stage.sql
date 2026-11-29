-- Fail fast instead of queueing behind a long lock; every migration starts with these.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
SET LOCAL statement_timeout = '60s';--> statement-breakpoint
-- #341: the furthest stage a request reached, for the conversion in «Метрики». A column with a default, then restored for the requests there are.
ALTER TABLE "client_request" ADD COLUMN "furthest_stage" text DEFAULT 'request' NOT NULL;--> statement-breakpoint
-- The stage it is at, unless «Отказ»; then what its intro lessons and its offer show, whichever is furthest.
UPDATE "client_request" AS r
SET "furthest_stage" = CASE
  WHEN r.stage = 'became_student' THEN 'became_student'
  WHEN r.stage = 'offer_sent' OR EXISTS (SELECT 1 FROM "client_request_offer" AS o WHERE o.request_id = r.id AND o.status <> 'draft') THEN 'offer_sent'
  WHEN r.stage = 'intro_held' OR EXISTS (SELECT 1 FROM "lesson" AS l WHERE l.student_id = r.student_id AND l.kind = 'intro' AND l.status = 'held') THEN 'intro_held'
  WHEN r.stage = 'intro_booked' OR EXISTS (SELECT 1 FROM "lesson" AS l WHERE l.student_id = r.student_id AND l.kind = 'intro') THEN 'intro_booked'
  ELSE 'request'
END;
