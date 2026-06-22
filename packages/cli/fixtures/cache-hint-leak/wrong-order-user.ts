import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(id: string, data: object) {
  await cache.del(`user:${id}`);
  const updated = await db.user.update({
    where: { id },
    data,
  });
  return updated;
}
