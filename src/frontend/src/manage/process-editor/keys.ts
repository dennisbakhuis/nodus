/** Key generation for method elements: slugs from labels, unique, stable. */

const MAX_KEY_LENGTH = 64;

/**
 * Turn a label into a key: lowercase letters, digits and hyphens, starting
 * with a letter, at most 64 characters.
 */
export function slugify(label: string, fallback = "item"): string {
  const ascii = label.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  let slug = ascii
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_KEY_LENGTH - 4)
    .replace(/-+$/g, "");
  if (slug === "") slug = fallback;
  if (!/^[a-z]/.test(slug)) slug = `${fallback}-${slug}`;
  return slug.slice(0, MAX_KEY_LENGTH - 4);
}

/** Make a key from a label that is not in `taken`, adding `-2`, `-3` and so on. */
export function uniqueKey(
  label: string,
  taken: Iterable<string>,
  fallback = "item",
): string {
  const used = new Set(taken);
  const base = slugify(label, fallback);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

export const KEY_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
