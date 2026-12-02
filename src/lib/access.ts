// photos.dorh.fyi sits behind Cloudflare Access. The app gets through with a
// service token (two Vercel variables); people still sign in with their email.
// Without the variables nothing is added, so this is harmless before Access is on.
export function accessHeaders(): Record<string, string> {
  const id = process.env.CF_ACCESS_CLIENT_ID?.trim();
  const secret = process.env.CF_ACCESS_CLIENT_SECRET?.trim();
  return id && secret ? { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret } : {};
}
