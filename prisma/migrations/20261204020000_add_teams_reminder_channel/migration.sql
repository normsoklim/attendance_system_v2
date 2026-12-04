-- Add TEAMS to the reminder delivery channels. Kept in its own migration so the
-- new enum value is committed before later migrations / runtime code use it.
ALTER TYPE "ReminderChannel" ADD VALUE IF NOT EXISTS 'TEAMS';
