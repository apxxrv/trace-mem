import { db } from '../../db';

export async function GET() {
  const orders = await db.order.findMany();
  return Response.json({ orders });
}
