import { lookup as lookupCallback } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent, fetch } from 'undici';

/*
 * SSRF-hardened remote plan fetcher.
 * Allows engineers to paste a public URL to an architectural roof plan PDF or
 * image without exposing internal network services:
 *  - Only http/https protocols without embedded credentials
 *  - DNS resolution checked on initial URL AND every redirect hop, then again
 *    when the socket opens so a changed DNS answer cannot redirect the request
 *  - Blocks every non-public IPv4 range, and all IPv6 outside global unicast
 *  - Stops reading at 30 MB and validates file type via magic bytes
 */

export class PlanFetchError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 | 502 = 502,
  ) {
    super(message);
  }
}

const MAX_BYTES = 30 * 1024 * 1024;
const ALLOWED_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

// IANA special-purpose ranges that must never be reachable from a pasted URL.
const blockedV4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) blockedV4.addSubnet(net, prefix, 'ipv4');

// Only 2000::/3 is global unicast. Mapped, NAT64, link-local and ULA all fall outside it.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
for (const [net, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) blockedV6.addSubnet(net, prefix, 'ipv6');

/** True for anything that is not a public address, including text that is not an IP. */
export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return blockedV4.check(ip, 'ipv4');
  if (family === 6) return !globalV6.check(ip, 'ipv6') || blockedV6.check(ip, 'ipv6');
  return true;
}

/** Resolver used by the socket itself, closing the gap between checking and connecting. */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookupCallback(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '');
    if (!addresses.length || addresses.some(a => isPrivateIp(a.address))) {
      return callback(new Error('Host resolves to a private or internal address.'), '');
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};
const publicOnly = new Agent({ connect: { lookup: publicLookup } });

export async function readCapped(body: AsyncIterable<Uint8Array> | null, limit = MAX_BYTES): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.length;
    if (size > limit) throw new PlanFetchError('File exceeds the 30 MB limit.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function validatePublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PlanFetchError('Invalid URL format.', 400);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new PlanFetchError('Only http and https URLs are allowed.', 400);
  }
  if (url.username || url.password) {
    throw new PlanFetchError('URLs with embedded credentials are not permitted.', 400);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) {
    throw new PlanFetchError(`Could not resolve host "${url.hostname}".`, 400);
  }
  if (addrs.some(a => isPrivateIp(a.address))) {
    throw new PlanFetchError('URLs resolving to private or internal network addresses are blocked.', 400);
  }
  return url;
}

export async function fetchRemotePlan(raw: string): Promise<{ name: string; mediaType: string; bytes: Buffer }> {
  let url = await validatePublicUrl(raw);
  let res: Awaited<ReturnType<typeof fetch>> | undefined;
  for (let hop = 0; hop < 5; hop++) {
    res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(45_000),
      headers: { 'user-agent': 'HeliosGridCPQ/1.0' },
      dispatcher: publicOnly,
    });
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) {
      await res.body?.cancel();
      url = await validatePublicUrl(new URL(next, url).toString());
      continue;
    }
    break;
  }
  if (!res || !res.ok) {
    throw new PlanFetchError(`Remote server responded with HTTP ${res?.status ?? 'no response'}.`, 502);
  }

  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > MAX_BYTES) throw new PlanFetchError('File exceeds the 30 MB limit.', 413);

  const bytes = await readCapped(res.body);

  const headerType = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  const sniffed =
    bytes.subarray(0, 5).toString('latin1') === '%PDF-'
      ? 'application/pdf'
      : bytes[0] === 0x89 && bytes[1] === 0x50
        ? 'image/png'
        : bytes[0] === 0xff && bytes[1] === 0xd8
          ? 'image/jpeg'
          : bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP'
            ? 'image/webp'
            : ALLOWED_TYPES[headerType]
              ? headerType
              : '';

  if (!sniffed) {
    throw new PlanFetchError('URL does not point to a valid PDF, PNG, JPEG, or WebP site plan.', 400);
  }

  const baseName = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? 'site-plan');
  const ext = ALLOWED_TYPES[sniffed]!;
  const name = (baseName.toLowerCase().endsWith(`.${ext}`) ? baseName : `${baseName}.${ext}`)
    .replace(/[^\w.\- ]+/g, '-')
    .slice(-120);

  return { name, mediaType: sniffed, bytes };
}
