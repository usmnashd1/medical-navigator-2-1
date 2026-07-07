'use strict';
const dns = require('dns').promises;
const net = require('net');
function normalizePossibleUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[a-z0-9.-]+\.[a-z]{2,}([/:?#].*)?$/i.test(raw)) return 'https://' + raw;
  return raw;
}
function ipToLong(ip) { const p = ip.split('.').map(Number); return ((p[0]<<24)>>>0)+((p[1]<<16)>>>0)+((p[2]<<8)>>>0)+(p[3]>>>0); }
function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIP(ip) === 4) {
    const n = ipToLong(ip);
    const ranges = [['0.0.0.0','0.255.255.255'],['10.0.0.0','10.255.255.255'],['100.64.0.0','100.127.255.255'],['127.0.0.0','127.255.255.255'],['169.254.0.0','169.254.255.255'],['172.16.0.0','172.31.255.255'],['192.0.0.0','192.0.0.255'],['192.168.0.0','192.168.255.255'],['198.18.0.0','198.19.255.255'],['224.0.0.0','255.255.255.255']];
    return ranges.some(([a,b]) => n >= ipToLong(a) && n <= ipToLong(b));
  }
  if (net.isIP(ip) === 6) {
    const lower = ip.toLowerCase();
    if (lower.startsWith('::ffff:')) return isPrivateIp(lower.slice(7));
    return lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80') || lower.startsWith('ff');
  }
  return true;
}
async function assertPublicUrl(rawUrl) {
  const u = new URL(String(rawUrl || '').trim());
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http/https URLs are allowed.');
  if (u.username || u.password) throw new Error('URLs containing credentials are blocked.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '0.0.0.0' || host.endsWith('.localhost') || host.endsWith('.local')) throw new Error('Local/private addresses are blocked.');
  const records = await dns.lookup(host, { all: true });
  if (!records.length) throw new Error('Could not resolve website address.');
  for (const r of records) if (isPrivateIp(r.address)) throw new Error('Private/internal network addresses are blocked.');
  return u.toString();
}
module.exports = { normalizePossibleUrl, assertPublicUrl, isPrivateIp };
