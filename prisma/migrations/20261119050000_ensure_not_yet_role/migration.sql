-- Ensure the NOT_YET_ROLE enum value exists for users who have not been
-- assigned a role yet. The Role row itself is ensured by prisma/seed.ts and
-- the super-admin roles API.
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'NOT_YET_ROLE';
