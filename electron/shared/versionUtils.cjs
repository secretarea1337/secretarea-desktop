'use strict';

const path = require('path');

function normalizeSemverTripleOrQuad(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/^v/i, '')
    .replace(/^release-/i, '');
  const match = cleaned.match(/(\d+\.\d+\.\d+(?:\.\d+)?)/);
  return match ? match[1] : null;
}

function normalizeTrimmedVersion(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  const match = str.match(/(\d+(?:\.\d+){1,3})/);
  if (!match || !match[1]) return '';
  const parts = match[1].split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length > 3 && parts[parts.length - 1] === 0) {
    parts.pop();
  }
  return parts.join('.');
}

function compareSemver(a, b, { minSegments = 0 } = {}) {
  const va = String(a || '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const vb = String(b || '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(va.length, vb.length, minSegments);
  for (let i = 0; i < len; i += 1) {
    const na = va[i] || 0;
    const nb = vb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function compareNormalizedTrimmedSemver(a, b) {
  const normA = normalizeTrimmedVersion(a);
  const normB = normalizeTrimmedVersion(b);
  if (!normA && !normB) return 0;
  if (!normA) return -1;
  if (!normB) return 1;
  return compareSemver(normA, normB);
}

function parseSha256Digest(rawDigest, { requirePrefix = false } = {}) {
  if (typeof rawDigest !== 'string') return null;
  const str = rawDigest.trim();
  const re = requirePrefix
    ? /^sha256:([a-fA-F0-9]{64})$/
    : /^(?:sha256:)?([0-9a-fA-F]{64})$/i;
  const match = str.match(re);
  return match && match[1] ? match[1].toLowerCase() : null;
}

function parseSha256ForFile(checksumText, fileName, { sameLineRegexOnly = false } = {}) {
  if (typeof checksumText !== 'string' || !checksumText.trim() || !fileName) return null;
  if (sameLineRegexOnly) {
    const escapedName = String(fileName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!escapedName) return null;
    const lineSpecificRegex = new RegExp(
      `(?:([0-9a-fA-F]{64})[^\\r\\n]{0,160}${escapedName})|(?:${escapedName}[^\\r\\n]{0,160}([0-9a-fA-F]{64}))`,
      'i'
    );
    const match = checksumText.match(lineSpecificRegex);
    return match ? (match[1] || match[2] || '').toLowerCase() || null : null;
  }

  const lowerTarget = String(fileName).toLowerCase();
  const baseTarget = path.basename(lowerTarget);
  const lines = checksumText.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const stdMatch = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (stdMatch) {
      const hash = stdMatch[1].toLowerCase();
      const candidate = stdMatch[2].trim().toLowerCase().replace(/^[*./\\]+/, '');
      if (candidate === lowerTarget || path.basename(candidate) === baseTarget) {
        return hash;
      }
    }
    if (trimmed.toLowerCase().includes(baseTarget)) {
      const anyHash = trimmed.match(/\b([a-fA-F0-9]{64})\b/);
      if (anyHash) return anyHash[1].toLowerCase();
    }
  }
  return null;
}

module.exports = {
  normalizeSemverTripleOrQuad,
  normalizeTrimmedVersion,
  compareSemver,
  compareNormalizedTrimmedSemver,
  parseSha256Digest,
  parseSha256ForFile,
};
