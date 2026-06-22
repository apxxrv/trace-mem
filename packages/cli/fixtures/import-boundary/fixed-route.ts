import { orderService } from '../../services/orders';

export async function GET() {
  const orders = await orderService.listRecent();
  return Response.json({ orders });
}
