export async function persistLogin(accessToken: string) {
  localStorage.setItem('accessToken', accessToken);
  return { ok: true };
}
