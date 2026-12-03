ALTER TABLE "applications" ADD COLUMN "reply_addresses" jsonb DEFAULT '[]'::jsonb NOT NULL;
