const fetch = require('node-fetch');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { SocksProxyAgent } = require('socks-proxy-agent');

const IP_SERVICES = [
  'https://ipinfo.io/json',
  'https://ifconfig.me/all.json',
  'https://api.ipify.org?format=json'
];

const IP_TIMEOUT = 10000;

// Loose but sufficient check that a string is a plausible IPv4 or IPv6
// address, so an HTML error page never gets treated as "the IP".
const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/;
const IPV6_RE = /^[0-9a-fA-F:]+$/;

function looksLikeIp(str) {
  if (!str || typeof str !== 'string') return false;
  const s = str.trim();
  if (IPV4_RE.test(s)) {
    return s.split('.').every(octet => Number(octet) <= 255);
  }
  return s.includes(':') && IPV6_RE.test(s) && s.length <= 45;
}

function flagEmoji(countryCode) {
  // cmd doesn't render flag emoji — show the lowercase ISO country code instead.
  if (!countryCode || countryCode.length !== 2) return '';
  return countryCode.toLowerCase();
}

function createAgent(proxyUrl) {
  if (!proxyUrl) return undefined;

  if (proxyUrl.startsWith('socks')) {
    return new SocksProxyAgent(proxyUrl);
  }
  return new HttpsProxyAgent(proxyUrl);
}

async function geolocateIp(ip) {
  try {
    // Deliberately no `agent` here — this queries public info about an IP
    // we already have, so it doesn't need to (and shouldn't have to) go
    // through the proxy. Avoids depending on the proxy's own geo service
    // being reachable/unblocked.
    const res = await fetch(`http://ip-api.com/json/${ip}?fields=status,countryCode,country,isp,org,as`, {
      signal: AbortSignal.timeout(IP_TIMEOUT)
    });
    if (!res.ok) return null;

    const data = await res.json();
    if (data.status !== 'success') return null;

    return {
      countryCode: data.countryCode ? data.countryCode.toUpperCase() : null,
      country: data.country || null,
      org: data.org || data.isp || data.as || null
    };
  } catch {
    return null;
  }
}

async function checkIp(proxyUrl) {
  const agent = createAgent(proxyUrl);
  let fallback = null;
  let lastError = null;

  for (const service of IP_SERVICES) {
    try {
      const res = await fetch(service, {
        agent,
        signal: AbortSignal.timeout(IP_TIMEOUT),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      });

      if (!res.ok) {
        // e.g. 403 from a service blocking Tor exit nodes — try the next one
        continue;
      }

      const text = await res.text();
      let data;

      try {
        data = JSON.parse(text);
      } catch {
        data = { ip: text.trim() };
      }

      const extractedIp = data.ip || data.query || text.trim();
      if (!looksLikeIp(extractedIp)) {
        // Response wasn't JSON and wasn't a bare IP either (e.g. an HTML
        // error/block page) — not usable, try the next service.
        continue;
      }

      const countryCode = (data.country_code || data.countryCode ||
        (data.country && data.country.length === 2 ? data.country : null) ||
        null)?.toUpperCase() || null;

      const countryName = data.country_name || data.country_name3 ||
        (data.country && data.country.length > 2 ? data.country : null) ||
        countryCode;

      const result = {
        ip: extractedIp,
        country: countryName,
        countryCode,
        org: data.org || data.isp || data.as || null
      };

      if (countryCode) {
        return result;
      }

      // Got an IP but no geo data from this service — remember it as a
      // fallback and keep trying other services for country info.
      if (!fallback) fallback = result;
    } catch (err) {
      lastError = err;
      continue;
    }
  }

  if (fallback) {
    // None of the IP services included geo data for this IP (e.g.
    // ifconfig.me never returns country at all) — look it up directly.
    const geo = await geolocateIp(fallback.ip);
    if (geo && geo.countryCode) {
      return { ...fallback, ...geo };
    }
    return fallback;
  }

  const detail = lastError ? ` (last error: ${lastError.message})` : '';
  throw new Error(`All IP check services failed${detail}`);
}

async function rotateProxy(proxies, currentIndex) {
  const nextIndex = (currentIndex + 1) % proxies.length;
  return { proxy: proxies[nextIndex], index: nextIndex };
}

module.exports = { checkIp, rotateProxy, createAgent, flagEmoji };
