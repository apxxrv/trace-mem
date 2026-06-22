import { paymentProvider } from './provider';

export async function retryCapture(paymentId: string) {
  const idempotencyKey = `capture:${paymentId}`;
  return paymentProvider.capture(paymentId, { idempotencyKey });
}
