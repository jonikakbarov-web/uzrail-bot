// Доступ к служебным адресам: ?key=SECRET или заголовок Authorization: Bearer SECRET
export function authorized(req) {
  const secret = process.env.SECRET;
  if (!secret) return false;
  const url = new URL(req.url, 'http://x');
  return url.searchParams.get('key') === secret || req.headers.authorization === `Bearer ${secret}`;
}
