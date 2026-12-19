ALTER TABLE "device_code" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "processed_webhook_event" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subscription" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "device_code" CASCADE;--> statement-breakpoint
DROP TABLE "processed_webhook_event" CASCADE;--> statement-breakpoint
DROP TABLE "subscription" CASCADE;--> statement-breakpoint
ALTER TABLE "invitation" ALTER COLUMN "role" SET DEFAULT 'developer';--> statement-breakpoint
ALTER TABLE "member" ALTER COLUMN "role" SET DEFAULT 'developer';--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "plan";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "razorpay_customer_id";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "razorpay_subscription_id";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "subscription_status";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "subscription_renews_at";