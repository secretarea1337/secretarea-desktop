'use strict';

const netTcp = require('net');
const path = require('path');

function hasHeaderControlChars(val) {
  return typeof val === 'string' && /[\r\n\0\x00-\x1f\x7f]/.test(val);
}

function isLoopbackHost(host) {
  const clean = String(host || '').trim().toLowerCase();
  return (
    clean === '127.0.0.1' ||
    clean === 'localhost' ||
    clean === '::1' ||
    clean === '[::1]'
  );
}

function isPrivateOrLoopbackHostname(rawHostname) {
  const host = String(rawHostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === 'localhost.localdomain' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // Block integer, hex, octal, and short IPv4 literal forms (e.g. 2130706433, 0x7f000001, 0177.0.0.1, 127.1)
  if (
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host) ||
    (/^(?:0[0-7]+|0x[0-9a-f]+|\d+)(?:\.(?:0[0-7]+|0x[0-9a-f]+|\d+)){1,3}$/i.test(host) &&
      netTcp.isIP(host) === 0)
  ) {
    return true;
  }

  const ipVer = netTcp.isIP(host);
  if (ipVer === 4) {
    const [a, b] = host.split('.').map((n) => parseInt(n, 10));
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVer === 6) {
    if (host === '::1' || host === '::') return true;
    if (/^fe[89ab][0-9a-f]?:/i.test(host)) return true; // link-local fe80::/10
    if (/^f[cd][0-9a-f]{0,2}:/i.test(host)) return true; // ULA fc00::/7
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice('::ffff:'.length);
      if (netTcp.isIP(mapped) === 4) {
        return isPrivateOrLoopbackHostname(mapped);
      }
      const hexPair = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        return isPrivateOrLoopbackHostname(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
      }
      return true;
    }
    return false;
  }
  return false;
}

function isAllowedHttpsUrl(rawUrl, allowedHosts, { allowSubdomains = false, maxLength = 4096 } = {}) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > maxLength || hasHeaderControlChars(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host) return false;
    if (allowedHosts instanceof Set) {
      if (allowedHosts.has(host)) return true;
      if (!allowSubdomains) return false;
      for (const allowed of allowedHosts) {
        if (host.endsWith(`.${allowed}`)) return true;
      }
      return false;
    }
    if (Array.isArray(allowedHosts)) {
      return allowedHosts.some((allowed) => {
        const norm = String(allowed || '').toLowerCase();
        return host === norm || (allowSubdomains && host.endsWith(`.${norm}`));
      });
    }
    return false;
  } catch {
    return false;
  }
}

function scrubSensitiveText(text, { extraSecret = '' } = {}) {
  let out = String(text || '');
  if (extraSecret) {
    out = out.split(extraSecret).join('[redacted]');
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._+/=-]+/gi, 'Bearer [redacted]')
    .replace(/(SID=)[^;\s]+/gi, '$1[redacted]')
    .replace(/(https?:\/\/)[^:/@\s]+:[^/@\s]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:token|key|apikey|api_key|password|secret|auth|sig|signature|access_token)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(--rpc-secret=)[^\s]+/gi, '$1[redacted]')
    .replace(/(token:)[^\s"',]+/gi, '$1[redacted]');
}

function sanitizeSafeFileName(rawName, fallback = 'download.bin') {
  const base = path.basename(String(rawName || '')).replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').trim();
  if (!base || base === '.' || base === '..') {
    return fallback;
  }
  return base;
}

module.exports = {
  hasHeaderControlChars,
  isLoopbackHost,
  isPrivateOrLoopbackHostname,
  isAllowedHttpsUrl,
  scrubSensitiveText,
  sanitizeSafeFileName,
};
