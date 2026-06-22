import { db } from '../db';

export async function updateUser(id: string, data: object) {
  const updated = await db.user.update({
    where: { id },
    data,
  });
  return updated;
}
