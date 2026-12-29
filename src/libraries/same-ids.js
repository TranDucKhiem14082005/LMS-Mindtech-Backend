import { invalidField } from './errors.js';

export function assertSameIds(existing, ids, field, message) {
  const wanted = new Set(ids);
  const isSame =
    wanted.size === ids.length && existing.length === ids.length && existing.every(({ id }) => wanted.has(id));
  if (!isSame) throw invalidField(field, message);
}
