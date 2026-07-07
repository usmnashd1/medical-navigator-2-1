'use strict';

const cheerio = require('cheerio');
const puppeteer = require('puppeteer-core');
const { access } = require('node:fs/promises');
const { exec } = require('node:child_process');
const { promisify } = require('node:util');

const DEFAULT_TIMEOUT = 20000;
let searchBrowserPromise = null;

function decodeHtml(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeResult(item, source) {
  try {
    const url = new URL(item.url || item.link);
    if (!['http:', 'https:'].includes(url.protocol)) return null;

    [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'gclid',
      'fbclid',
      'ved',
      'usg',
      'sa'
    ].forEach(k => url.searchParams.delete(k));

    return {
      title: decodeHtml(item.title) || url.hostname,
      url: url.toString(),
      label: decodeHtml(item.title) || url.hostname,
      description: decodeHtml(item.description || item.snippet),
      source
    };
  } catch {
    return null;
  }
}

function decodeGoogleHref(href) {
  try {
    const url = new URL(decodeHtml(href), 'https://www.google.com');
    if (url.pathname === '/url') {
      return url.searchParams.get('q') || url.searchParams.get('url') || '';
    }
    return url.toString();
  } catch {
    return '';
  }
}

function parseGoogleHtml(html, limit = 8) {
  const body = String(html || '');

  if (/unusual traffic|automated queries|our systems have detected|recaptcha|sorry\/index/i.test(body)) {
    const error = new Error('Google HTML blocked this request');
    error.code = 'GOOGLE_BLOCKED';
    throw error;
  }

  const $ = cheerio.load(body);
  const results = [];
  const seen = new Set();

  $('#search a:has(h3), a:has(h3)').each((_, anchor) => {
    if (results.length >= limit) return false;

    const href = decodeGoogleHref($(anchor).attr('href'));
    const title = $(anchor).find('h3').first().text();
    const container = $(anchor).closest('div.MjjYud, div.g, div[data-sokoban-container], div[jscontroller], div');
    const description = container
      .find('.VwiC3b, .aCOpRe, [data-sncf], div[style*="-webkit-line-clamp"], span')
      .map((_, el) => $(el).text())
      .get()
      .find(t => decodeHtml(t).length > 35 && !decodeHtml(t).includes(decodeHtml(title))) || '';

    const item = normalizeResult({ url: href, title, description }, 'google_html');

    if (!item) return;
    const host = new URL(item.url).hostname;
    if (/google\./i.test(host)) return;
    if (seen.has(item.url)) return;

    seen.add(item.url);
    results.push(item);
  });

  return results;
}

function parseDuckDuckGoHtml(html, limit = 8) {
  const results = [];
  const pattern = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)/gi;

  for (const match of String(html || '').matchAll(pattern)) {
    let href = decodeHtml(match[1]);

    try {
      const u = new URL(href, 'https://html.duckduckgo.com');
      const target = u.searchParams.get('uddg');
      href = target ? decodeURIComponent(target) : u.toString();
    } catch {}

    const item = normalizeResult({
      url: href,
      title: match[2],
      description: match[3] || match[4]
    }, 'duckduckgo');

    if (item) results.push(item);
    if (results.length >= limit) break;
  }

  return results;
}

async function findChromium() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;

  const candidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/opt/google/chrome/google-chrome'
  ];

  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }

  try {
    const { stdout } = await promisify(exec)('command -v chromium || command -v chromium-browser || command -v google-chrome || true');
    return stdout.trim().split('\n')[0] || undefined;
  } catch {
    return undefined;
  }
}

async function getSearchBrowser() {
  if (!searchBrowserPromise) {
    searchBrowserPromise = (async () => {
      const executablePath = await findChromium();
      if (!executablePath) {
        throw new Error('Chromium not found. Replit must install pkgs.chromium from replit.nix first.');
      }

      return puppeteer.launch({
        headless: 'new',
        executablePath,
        timeout: Number(process.env.BROWSER_LAUNCH_TIMEOUT_MS || 30000),
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-first-run',
          '--no-zygote',
          '--window-size=1365,900',
          '--disable-blink-features=AutomationControlled',
          '--disable-features=HttpsFirstBalancedModeAutoEnable'
        ]
      });
    })().catch(err => {
      searchBrowserPromise = null;
      throw err;
    });
  }

  return searchBrowserPromise;
}

async function closeSearchBrowser() {
  if (!searchBrowserPromise) return;
  try {
    const browser = await searchBrowserPromise;
    await browser.close();
  } catch {}
  searchBrowserPromise = null;
}

async function acceptGoogleConsent(page) {
  await page.evaluate(() => {
    const wanted = [
      'accept all',
      'i agree',
      'agree',
      'accept',
      'reject all'
    ];

    const nodes = Array.from(document.querySelectorAll('button, input[type="submit"], div[role="button"]'));

    for (const node of nodes) {
      const text = String(node.innerText || node.value || node.getAttribute('aria-label') || '').trim().toLowerCase();
      if (wanted.some(w => text === w || text.includes(w))) {
        node.click();
        return true;
      }
    }

    return false;
  }).catch(() => false);

  await new Promise(resolve => setTimeout(resolve, 1200));
}

async function setupGooglePage(page) {
  await page.setViewport({ width: 1365, height: 900, deviceScaleFactor: 1 });
  await page.setUserAgent(
    process.env.GOOGLE_USER_AGENT ||
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
  );
  await page.setExtraHTTPHeaders({
    'Accept-Language': process.env.GOOGLE_ACCEPT_LANGUAGE || 'en-US,en;q=0.9,ur;q=0.8'
  });

  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en', 'ur'] });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
  });
}

async function extractGoogleResults(page, limit) {
  return page.evaluate(max => {
    const clean = value => String(value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const isBlocked = /unusual traffic|automated queries|our systems have detected|not a robot|captcha|recaptcha/i
      .test(document.body?.innerText || '');

    function cleanGoogleUrl(href) {
      try {
        const u = new URL(href, location.href);

        if (u.hostname.includes('google.') && u.pathname === '/url') {
          return u.searchParams.get('q') || u.searchParams.get('url') || '';
        }

        return u.toString();
      } catch {
        return '';
      }
    }

    function isGoogleInternal(url) {
      try {
        const u = new URL(url);
        if (!/^https?:$/.test(u.protocol)) return true;
        if (/google\./i.test(u.hostname)) return true;
        if (/webcache|translate\.google|accounts\.google|support\.google/i.test(u.hostname)) return true;
        return false;
      } catch {
        return true;
      }
    }

    function descriptionNear(anchor, title, url) {
      const blocks = [];
      let node = anchor;

      for (let i = 0; i < 7 && node; i += 1) {
        const text = clean(node.innerText || '');
        if (text && text.length > title.length) blocks.push(text);
        node = node.parentElement;
      }

      for (const block of blocks) {
        const lines = block
          .split(/\n|(?<=\.)\s+/)
          .map(clean)
          .filter(Boolean)
          .filter(line => line !== title)
          .filter(line => !line.includes(url))
          .filter(line => !/^https?:\/\//i.test(line))
          .filter(line => line.length >= 35)
          .filter(line => !/cached|similar|translate this page|people also ask/i.test(line));

        if (lines.length) return lines[0].slice(0, 280);
      }

      return '';
    }

    const results = [];
    const seen = new Set();
    const h3s = Array.from(document.querySelectorAll('#search a h3, a h3'));

    for (const h3 of h3s) {
      if (results.length >= max) break;

      const anchor = h3.closest('a[href]');
      if (!anchor) continue;

      const title = clean(h3.innerText || h3.textContent || '');
      const url = cleanGoogleUrl(anchor.href || anchor.getAttribute('href') || '');

      if (!title || !url) continue;
      if (isGoogleInternal(url)) continue;
      if (seen.has(url)) continue;

      seen.add(url);
      results.push({
        title,
        url,
        description: descriptionNear(anchor, title, url),
        source: 'google_puppeteer'
      });
    }

    return {
      title: document.title || '',
      finalUrl: location.href,
      isBlocked,
      textSample: clean(document.body?.innerText || '').slice(0, 500),
      results
    };
  }, limit);
}

async function googlePuppeteerSearch(query, limit = 8) {
  const max = Math.max(1, Math.min(Number(limit) || 8, 10));
  const browser = await getSearchBrowser();
  const page = await browser.newPage();

  try {
    await setupGooglePage(page);

    const directUrl = new URL('https://www.google.com/search');
    directUrl.search = new URLSearchParams({
      q: query,
      num: String(max),
      hl: process.env.GOOGLE_SEARCH_HL || 'en',
      gl: process.env.GOOGLE_SEARCH_GL || 'us',
      pws: '0',
      filter: '0',
      safe: 'active'
    });

    await page.goto(directUrl.toString(), {
      waitUntil: 'domcontentloaded',
      timeout: Number(process.env.GOOGLE_SEARCH_TIMEOUT_MS || DEFAULT_TIMEOUT)
    });

    await acceptGoogleConsent(page);
    await page.waitForSelector('#search, textarea[name="q"], input[name="q"], body', {
      timeout: Number(process.env.GOOGLE_SEARCH_TIMEOUT_MS || DEFAULT_TIMEOUT)
    }).catch(() => {});

    await new Promise(resolve => setTimeout(resolve, 1800));

    let extracted = await extractGoogleResults(page, max);

    if (!extracted.results.length && !extracted.isBlocked) {
      await page.goto('https://www.google.com/ncr', {
        waitUntil: 'domcontentloaded',
        timeout: Number(process.env.GOOGLE_SEARCH_TIMEOUT_MS || DEFAULT_TIMEOUT)
      }).catch(() => {});

      await acceptGoogleConsent(page);

      const searchBox = await page.$('textarea[name="q"], input[name="q"]');
      if (searchBox) {
        await searchBox.click({ clickCount: 3 }).catch(() => {});
        await searchBox.type(query, { delay: 40 });
        await page.keyboard.press('Enter');
        await page.waitForNavigation({
          waitUntil: 'domcontentloaded',
          timeout: Number(process.env.GOOGLE_SEARCH_TIMEOUT_MS || DEFAULT_TIMEOUT)
        }).catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 1800));
        extracted = await extractGoogleResults(page, max);
      }
    }

    if (extracted.isBlocked) {
      const err = new Error('Google showed CAPTCHA / unusual traffic page in Puppeteer');
      err.debug = extracted.textSample;
      throw err;
    }

    return extracted.results
      .map(x => normalizeResult(x, 'google_puppeteer'))
      .filter(Boolean)
      .slice(0, max);
  } finally {
    await page.close().catch(() => {});
  }
}

async function googleHtmlSearch(query, limit) {
  const url = new URL('https://www.google.com/search');
  url.search = new URLSearchParams({
    q: query,
    num: String(Math.min(limit, 10)),
    hl: process.env.GOOGLE_SEARCH_HL || 'en',
    gl: process.env.GOOGLE_SEARCH_GL || 'us',
    safe: 'active',
    filter: '0',
    pws: '0'
  });

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Number(process.env.GOOGLE_SEARCH_TIMEOUT_MS || DEFAULT_TIMEOUT)
  );

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9,ur;q=0.8'
      }
    });

    if (!res.ok) throw new Error(`Google HTML HTTP ${res.status}`);
    return parseGoogleHtml(await res.text(), limit);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Number(process.env.SEARCH_TIMEOUT_MS || DEFAULT_TIMEOUT)
  );

  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function googleSearch(query, limit) {
  const key = process.env.GOOGLE_API_KEY || process.env.GOOGLE_SEARCH_API_KEY;
  const cx = process.env.GOOGLE_CSE_ID || process.env.GOOGLE_CX;

  if (!key || !cx) return [];

  const u = new URL('https://www.googleapis.com/customsearch/v1');
  u.search = new URLSearchParams({
    key,
    cx,
    q: query,
    num: String(Math.min(limit, 10)),
    safe: 'active'
  });

  const data = await fetchJson(u);
  return (data.items || [])
    .map(x => normalizeResult(x, 'google'))
    .filter(Boolean);
}

async function braveSearch(query, limit) {
  if (!process.env.BRAVE_SEARCH_API_KEY) return [];

  const u = new URL('https://api.search.brave.com/res/v1/web/search');
  u.search = new URLSearchParams({
    q: query,
    count: String(Math.min(limit, 20)),
    safesearch: 'moderate'
  });

  const data = await fetchJson(u, {
    headers: {
      Accept: 'application/json',
      'X-Subscription-Token': process.env.BRAVE_SEARCH_API_KEY
    }
  });

  return (data.web?.results || [])
    .map(x => normalizeResult(x, 'brave'))
    .filter(Boolean);
}

async function duckDuckGoSearch(query, limit) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Number(process.env.SEARCH_TIMEOUT_MS || DEFAULT_TIMEOUT)
  );

  try {
    const body = new URLSearchParams({ q: query });
    const res = await fetch('https://html.duckduckgo.com/html/', {
      method: 'POST',
      body,
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });

    if (!res.ok) throw new Error(`DuckDuckGo HTTP ${res.status}`);
    return parseDuckDuckGoHtml(await res.text(), limit);
  } finally {
    clearTimeout(timer);
  }
}

async function searchWeb(query, limit = 8) {
  const max = Math.max(1, Math.min(Number(limit) || 8, 15));
  const errors = [];
  let results = [];

  const providers = [
    ['Google Puppeteer', googlePuppeteerSearch],
    ['Google HTML', googleHtmlSearch],
    ['Google CSE', googleSearch],
    ['Brave', braveSearch],
    ['DuckDuckGo', duckDuckGoSearch]
  ];

  for (const [name, fn] of providers) {
    if (results.length >= max) break;

    try {
      const found = await fn(query, max);
      if (Array.isArray(found) && found.length) results.push(...found);
    } catch (e) {
      errors.push(`${name}: ${e.message || String(e)}`);
    }
  }

  const seen = new Set();
  results = results
    .filter(x => {
      const key = x.url.replace(/\/$/, '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, max);

  return { results, errors };
}

process.once('SIGINT', closeSearchBrowser);
process.once('SIGTERM', closeSearchBrowser);

module.exports = {
  decodeHtml,
  decodeGoogleHref,
  normalizeResult,
  parseGoogleHtml,
  parseDuckDuckGoHtml,
  googlePuppeteerSearch,
  searchWeb,
  closeSearchBrowser
};
