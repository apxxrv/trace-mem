export async function persistLogin(_accessToken: string) {
  return { ok: true, session: 'httpOnly-cookie-managed-by-server' };
}
