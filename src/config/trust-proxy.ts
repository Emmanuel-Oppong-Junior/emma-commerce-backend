import { isIP } from 'node:net';

/** Express's `trust proxy`: a hop count, or the proxy addresses (IPs, CIDRs or Express's named ranges). */
export type TrustProxySetting = number | string[];

export const DEFAULT_TRUST_PROXY = 'loopback';

const MAX_PROXY_HOPS = 10;
const NAMED_RANGES = new Set(['loopback', 'linklocal', 'uniquelocal']);

function isAddressOrRange(entry: string): boolean {
  if (NAMED_RANGES.has(entry)) return true;
  const [address, prefix, ...rest] = entry.split('/');
  if (rest.length > 0) return false;
  const family = isIP(address);
  if (family === 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (family === 4 ? 32 : 128);
}

/**
 * Parses TRUST_PROXY. "true" (trust every hop) is refused: it lets any client choose its own address through
 * X-Forwarded-For, which every per-IP limit keys on. Returns null for an invalid value.
 */
export function parseTrustProxy(value: string): TrustProxySetting | null {
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    return hops <= MAX_PROXY_HOPS ? hops : null;
  }
  const entries = trimmed
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (entries.length === 0 || !entries.every(isAddressOrRange)) return null;
  return entries;
}
