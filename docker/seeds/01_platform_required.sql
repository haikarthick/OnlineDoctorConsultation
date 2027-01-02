-- ============================================================
-- VetCare Platform - MANDATORY Platform Seed Data
-- ============================================================
-- Run this on EVERY environment (production, development, staging).
-- Contains only data the platform CANNOT run without.
--
-- Execution order:
--   1. docker/init.sql           (schema + tables)
--   2. backend/migrations/*.sql  (incremental schema changes)
--   3. THIS FILE                 (mandatory platform data)
--   4. 03_demo_data.sql          (OPTIONAL - dev/demo only, NEVER production)
-- ============================================================

-- ── Platform Admin User ────────────────────────────────────────
-- Starter password Admin@123 (bcrypt hash). A live site (production without SEED_ON_STARTUP) refuses it at sign-in:
-- run `npm --prefix backend run admin:password` right after this file (docker/seeds/README.md).
INSERT INTO users (id, email, first_name, last_name, role, phone, password_hash, is_active)
VALUES (
  'a0000000-0000-0000-0000-000000000001',
  'admin@vetcare.com', 'System', 'Admin', 'admin', '',
  '$2a$10$RlWrPlmVC6hPxDMki3mX3.u98NgKNMfOH4/uPH2zaRIlYsvkL7LmK',
  true
) ON CONFLICT (email) DO NOTHING;

-- ── Settings the server does not create itself ──────────────────
-- Every other default (date and time format, join window, booking limits, currency, permissions) is created by the
-- server at start-up (utils/database/seed/phase1GeneralSafetyNets.ts, PermissionService.seedDefaults): one place each.
-- This file used to list US-style values here (USD, MM/DD/YYYY) and permission rows under a column that does not exist
-- (is_granted); that one error rolled the whole file back, admin account included, on a new database.
INSERT INTO system_settings (id, key, value, category, description)
VALUES
  (gen_random_uuid(), 'booking.patientNoShowRescheduleLimit', '1', 'booking', 'Max reschedules after patient no-show (0 = unlimited)')
ON CONFLICT (key) DO NOTHING;
