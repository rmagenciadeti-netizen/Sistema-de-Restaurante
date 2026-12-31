// The RM runs its own inference. A model endpoint is only accepted when it is infrastructure the RM controls: this machine, a private network
// (RFC 1918 / IPv6 unique local), a single-label service name (Render private network, Docker), an internal DNS suffix, or a host the operator
// explicitly lists in RM_AI_ALLOWED_HOSTS on the server. Nothing typed in a panel can point the conversations at a third-party AI service.
const PRIVATE_V4 = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const INTERNAL_SUFFIX = /\.(internal|local|localhost|lan)$/;

export function isControlledHost(hostname: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  const allowed = (env.RM_AI_ALLOWED_HOSTS ?? '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
  if (allowed.includes(host)) return true;
  if (host === 'localhost' || host === '::1') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return PRIVATE_V4.test(host);
  if (host.includes(':')) return /^f[cd][0-9a-f]{2}:/.test(host);
  // A name without a dot only resolves inside the private network. Purely numeric or hexadecimal forms are alternative spellings of public IPs.
  if (!host.includes('.')) return !/^(0x[0-9a-f]+|\d+)$/.test(host);
  return INTERNAL_SUFFIX.test(host);
}

// Plain http is fine inside the private network; a host reached over the public internet (allow-listed) must use https.
export function isControlledUrl(value: string, env: NodeJS.ProcessEnv = process.env): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return false;
  if (!isControlledHost(url.hostname, env)) return false;
  return url.protocol === 'https:' || isControlledHost(url.hostname, { ...env, RM_AI_ALLOWED_HOSTS: '' });
}
