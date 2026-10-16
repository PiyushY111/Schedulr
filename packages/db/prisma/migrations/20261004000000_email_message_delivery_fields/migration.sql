-- AlterTable
ALTER TABLE "email_messages" ADD COLUMN     "from_name" TEXT,
ADD COLUMN     "ics_body" TEXT,
ADD COLUMN     "reply_to" CITEXT,
ADD COLUMN     "unsubscribe_token" TEXT;

-- An invite carries its method, and only a REMINDER carries an unsubscribe token.
ALTER TABLE "email_messages"
  ADD CONSTRAINT "email_messages_ics_pair" CHECK (("ics_method" IS NULL) = ("ics_body" IS NULL)),
  ADD CONSTRAINT "email_messages_unsubscribe_reminder_only"
    CHECK ("unsubscribe_token" IS NULL OR "category" = 'REMINDER');
