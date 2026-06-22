import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(id: string, data: object) {
  const updated = await db.user.update({
    where: { id },
    data,
  });
  await cache.del('user:wrong');
  return updated;
}
