export const REQUIRED_MIGRATIONS = [
  '0001_platform_tenant_security.sql',
  '0002_outbox_delivery_state.sql',
  '0003_tenant_directory_rls.sql',
  '0004_runtime_role_grants.sql',
  '0005_identity_memberships.sql',
  '0006_membership_service_points.sql',
] as const;

export function findMissingMigrations(appliedVersions: readonly string[]): string[] {
  const applied = new Set(appliedVersions);
  return REQUIRED_MIGRATIONS.filter((migration) => !applied.has(migration));
}
