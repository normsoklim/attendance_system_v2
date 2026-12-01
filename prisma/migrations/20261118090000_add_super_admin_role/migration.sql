-- Add SUPER_ADMIN to RoleName enum
-- This migration adds the SUPER_ADMIN role value to the RoleName enum

-- AlterEnum
ALTER TYPE "RoleName" ADD VALUE 'SUPER_ADMIN';
