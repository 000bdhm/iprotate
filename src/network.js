'use strict';

const fetch = require('node-fetch');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { SocksProxyAgent } = require('socks-proxy-agent');

/**
 * IP echo services, tried in order. Each returns JSON containing the address
 * the request was seen from. A 403 or an HTML block page just moves on to the
 * next service, which matters a lot for Tor exit nodes.
 */
const IP_SERVICES = Object.freeze([
  'https://ipinfo.io/json',
  'https://ifconfig.me/all.json',
  'https://api.ipify.org?format=json',
]);

const DEFAULT_TIMEOUT_MS = 10_000;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_RE = /^[0-9a-fA-F:]+$/;
const COUNTRY_CODE_RE = /^[a-z]{2}$/i;

/**
 * Loose but sufficient validation so an HTML error page never gets reported
 * as "your new IP".
 */
function looksLikeIp(value) {
  if (typeof value !== 'string') return false;

  const candidate = value.trim();

  if (IPV4_RE.test(candidate)) {
    return candidate.split('.').every(octet => Number(octet) <= 255);
  }

  return candidate.includes(':') && IPV6_RE.test(candidate) && candidate.length <= 45;
}

/**
 * Windows consoles do not render regional-indicator flag pairs, so the CLI
 * shows the ISO country code instead.
 */
function formatCountryCode(code) {
  return typeof code === 'string' && COUNTRY_CODE_RE.test(code) ? code.toUpperCase() : '';
}

function createAgent(proxyUrl) {
  if (!proxyUrl) return undefined;
  return proxyUrl.startsWith('socks') ? new SocksProxyAgent(proxyUrl) : new HttpsProxyAgent(proxyUrl);
}

/**
 * Look up geo data for an address we already know.
 *
 * Deliberately does not use the proxy: this is public information about an IP,
 * and it should not depend on the proxy's own geo endpoint being reachable.
 */
async function geolocateIp(ip, { timeout = DEFAULT_TIMEOUT_MS } = {}) {
  try {
    const res = await fetch(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,countryCode,country,isp,org,as`,
      { signal: AbortSignal.timeout(timeout) }
    );
    if (!res.ok) return null;

    const data = await res.json();
    if (data.status !== 'success') return null;

    return {
      countryCode: formatCountryCode(data.countryCode) || null,
      country: data.country || null,
      org: data.org || data.isp || data.as || null,
    };
  } catch {
    return null;
  }
}

function extractIp(data, rawText) {
  const candidates = [data.ip, data.ip_addr, data.query, rawText.trim()];
  const found = candidates.find(looksLikeIp);
  return found ? found.trim() : null;
}

function extractCountry(data) {
  const code =
    data.country_code ||
    data.countryCode ||
    (typeof data.country === 'string' && data.country.length === 2 ? data.country : null);

  return {
    countryCode: formatCountryCode(code) || null,
    country:
      data.country_name ||
      (typeof data.country === 'string' && data.country.length > 2 ? data.country : null) ||
      null,
    org: data.org || data.isp || data.as || null,
  };
}

/**
 * Ask an IP echo service which address it sees, optionally through a proxy.
 * Falls back through IP_SERVICES and then to a direct geo lookup when no
 * service returned country information.
 */
async function checkIp(proxyUrl, { timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const agent = createAgent(proxyUrl);
  let fallback = null;
  let lastError = null;

  for (const service of IP_SERVICES) {
    try {
      const res = await fetch(service, {
        agent,
        signal: AbortSignal.timeout(timeout),
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      });

      if (!res.ok) continue;

      const rawText = await res.text();
      let data = {};
      try {
        data = JSON.parse(rawText);
      } catch {
        data = { ip: rawText.trim() };
      }

      const ip = extractIp(data, rawText);
      if (!ip) continue;

      const result = { ip, ...extractCountry(data) };
      if (result.countryCode) return result;

      // Got the address but no geo data yet — remember it and keep looking.
      if (!fallback) fallback = result;
    } catch (err) {
      lastError = err;
    }
  }

  if (fallback) {
    const geo = await geolocateIp(fallback.ip, { timeout });
    return geo && geo.countryCode ? { ...fallback, ...geo } : fallback;
  }

  const detail = lastError ? ` (last error: ${lastError.message})` : '';
  throw new Error(`All IP echo services failed${detail}`);
}

module.exports = {
  IP_SERVICES,
  DEFAULT_TIMEOUT_MS,
  looksLikeIp,
  formatCountryCode,
  createAgent,
  geolocateIp,
  checkIp,
};
