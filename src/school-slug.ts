export const SCHOOL_SLUG_PATTERN = '[a-z0-9]+(?:-[a-z0-9]+)*';

export function isValidSchoolSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 63 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function schoolPath(slug: string): string {
  if (!isValidSchoolSlug(slug)) throw new Error('Invalid school code.');
  return `/schools/${slug}`;
}
