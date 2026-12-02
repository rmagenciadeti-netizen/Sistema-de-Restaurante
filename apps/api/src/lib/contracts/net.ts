import { isIP } from 'node:net';

type HeaderBag = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const clean = (value: string | null | undefined): string | null => {
  const text = (value ?? '').trim().replace(/^::ffff:/i, '');
  return isIP(text) ? text : null;
};

// The browsers reach this API through the Vercel proxy of the web/admin apps, so Express' req.ip is Vercel's egress address. The client address is the one
// Vercel recorded: `x-vercel-forwarded-for`, or the entry before the last one of `x-forwarded-for` (the last is added by the host's load balancer).
// Both can be forged by someone calling the API directly: that is why the evidence also stores the raw chain and the peer address.
export function clientIp(req: { ip?: string; headers: HeaderBag }): string | null {
  const vercel = clean(first(req.headers['x-vercel-forwarded-for'])?.split(',')[0]);
  if (vercel) return vercel;
  const chain = (first(req.headers['x-forwarded-for']) ?? '').split(',').map(item => item.trim()).filter(Boolean);
  if (chain.length >= 2) return clean(chain[chain.length - 2]) ?? clean(req.ip);
  return clean(req.ip) ?? clean(chain[0]);
}

export const networkOf = (req: { ip?: string; headers: HeaderBag }) => ({
  ip: clientIp(req), peer: clean(req.ip), forwardedFor: (first(req.headers['x-forwarded-for']) ?? '').slice(0, 300) || null,
});
