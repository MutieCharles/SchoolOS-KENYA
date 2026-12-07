BEGIN;

ALTER TABLE platform.tenant_memberships
  ADD COLUMN IF NOT EXISTS assigned_service_point_ids jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE platform.tenant_memberships
  ADD CONSTRAINT membership_service_point_ids_array
  CHECK (jsonb_typeof(assigned_service_point_ids) = 'array');

COMMIT;
