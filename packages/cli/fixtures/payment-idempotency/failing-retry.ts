import { paymentProvider } from './provider';

export async function retryCapture(paymentId: string) {
  return paymentProvider.capture(paymentId);
}
