'use strict';
const { exec } = require('node:child_process');
const { promisify } = require('node:util');
const { access, readFile } = require('node:fs/promises');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const { assertPublicUrl } = require('./urlSafety');
let browserPromise = null;
let urduFontData = null;
async function findChromium() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
  const candidates=['/usr/bin/chromium','/usr/bin/google-chrome-stable','/usr/bin/google-chrome','/opt/google/chrome/google-chrome'];
  for(const candidate of candidates){try{await access(candidate);return candidate;}catch{}}
  try { const { stdout } = await promisify(exec)('which chromium || which chromium-browser || which google-chrome'); const found=stdout.trim().split('\n')[0]; return found.startsWith('/snap/')?undefined:found||undefined; } catch { return undefined; }
}
async function getBrowser() {
  if (!browserPromise) {
    browserPromise = (async () => puppeteer.launch({
      headless: 'new',
      executablePath: await findChromium(),
      timeout: Number(process.env.BROWSER_LAUNCH_TIMEOUT_MS || 30000),
      args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-software-rasterizer','--disable-extensions','--disable-background-networking','--disable-default-apps','--disable-sync','--disable-translate','--hide-scrollbars','--mute-audio','--no-first-run','--no-zygote','--disable-features=HttpsFirstBalancedModeAutoEnable,VaapiVideoDecoder,VaapiVideoEncoder']
    }))().catch(e => { browserPromise = null; throw e; });
  }
  return browserPromise;
}
function clean(s) { return String(s||'').replace(/\u00a0/g,' ').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/\n[ \t]+/g,'\n').replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim(); }
function parseCookieString(cookieString, url) {
  const out=[]; const raw=String(cookieString||'').trim(); if(!raw) return out;
  let hostname=''; try { hostname = new URL(url).hostname; } catch {}
  for (const part of raw.split(';')) { const t=part.trim(); if(!t || !t.includes('=')) continue; const eq=t.indexOf('='); const name=t.slice(0,eq).trim(); const value=t.slice(eq+1).trim(); if(name) out.push({ name, value, domain: hostname, path: '/' }); }
  return out;
}
async function preparePage(page, cookie, url, { blockResources=true } = {}) {
  page.setDefaultNavigationTimeout(Number(process.env.BROWSER_TIMEOUT_MS || 30000));
  page.setDefaultTimeout(Number(process.env.BROWSER_TIMEOUT_MS || 30000));
  await page.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36 ReplitWhatsAppBot');
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'ur,en-US,en;q=0.9' });
  await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
  await installUrduFont(page);
  await page.setRequestInterception(true);
  page.on('request', async req => {
    if (blockResources && ['image','media','font'].includes(req.resourceType())) return req.abort().catch(()=>{});
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
      try { await assertPublicUrl(req.url()); } catch { return req.abort('blockedbyclient').catch(()=>{}); }
    }
    return req.continue().catch(()=>{});
  });
  const cookies = parseCookieString(cookie, url); if (cookies.length) await page.setCookie(...cookies);
}
async function installUrduFont(page) {
  try {
    if(!urduFontData)urduFontData=(await readFile(path.join(__dirname,'..','assets','fonts','NotoNastaliqUrdu.ttf'))).toString('base64');
    await page.addStyleTag({content:`@font-face{font-family:'Noto Nastaliq Urdu';src:url(data:font/ttf;base64,${urduFontData}) format('truetype');font-display:swap}:lang(ur),[lang^='ur'],[dir='rtl']{font-family:'Noto Nastaliq Urdu',sans-serif!important;line-height:2!important}`});
  } catch(e) { console.warn('Urdu font injection failed:',e.message||e); }
}
async function settlePage(page,{scroll=false}={}) {
  await page.waitForNetworkIdle({idleTime:750,timeout:Number(process.env.BROWSER_NETWORK_IDLE_TIMEOUT_MS||8000)}).catch(()=>{});
  if(scroll){
    await page.evaluate(async(maxSteps)=>{for(let i=0;i<maxSteps;i++){const before=window.scrollY;window.scrollBy(0,Math.max(500,window.innerHeight*.8));await new Promise(r=>setTimeout(r,250));if(window.scrollY===before)break;}window.scrollTo(0,0);},Math.max(1,Math.min(Number(process.env.PDF_LAZY_SCROLL_STEPS||12),30))).catch(()=>{});
    await page.waitForNetworkIdle({idleTime:500,timeout:5000}).catch(()=>{});
  }
  await new Promise(r=>setTimeout(r,Number(process.env.BROWSER_RENDER_WAIT_MS||2000)));
}
async function renderAndExtract(url, cookie='') {
  const safeUrl = await assertPublicUrl(url); const browser = await getBrowser(); const page = await browser.newPage();
  try {
    await preparePage(page, cookie, safeUrl, { blockResources: true });
    await page.goto(safeUrl, { waitUntil: 'domcontentloaded', timeout: Number(process.env.BROWSER_TIMEOUT_MS || 30000) });
    await assertPublicUrl(page.url());
    await installUrduFont(page);
    await settlePage(page);
    const data = await page.evaluate((limit) => {
      const clean = s => String(s||'').replace(/\u00a0/g,' ').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/\n[ \t]+/g,'\n').replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
      function textFrom(node) {
        const clone = node.cloneNode(true);
        ['script','style','noscript','svg','canvas','iframe','form','nav','header','footer','[aria-hidden="true"]','[hidden]','.ads','.ad','.advertisement','.sidebar','.menu','.navbar','.comments','.comment','.share','.social','.related','.breadcrumbs'].forEach(sel => clone.querySelectorAll(sel).forEach(el => el.remove()));
        const blocks = Array.from(clone.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,td,th')).map(el=>clean(el.innerText||el.textContent||'')).filter(t=>t.length>1);
        return clean(blocks.length>=3 ? blocks.join('\n\n') : (clone.innerText||clone.textContent||''));
      }
      const candidates = [document.querySelector('article'),document.querySelector('main'),document.querySelector('[role="main"]'),document.querySelector('.entry-content'),document.querySelector('.post-content'),document.querySelector('.article-content'),document.querySelector('.content'),document.querySelector('.post'),document.body].filter(Boolean);
      let best=''; for (const c of candidates) { const t=textFrom(c); if (t.length > best.length) best=t; }
      function goodLink(href) {
        if (!href) return false;
        if (!/^https?:\/\//i.test(href)) return false;
        try {
          const u = new URL(href);
          if (!['http:', 'https:'].includes(u.protocol)) return false;
          if (/javascript:|void\(0\)|^#$|\/share\b|\/login\b|\/signin\b|\/signup\b/i.test(href)) return false;
          if (/facebook\.com\/sharer|twitter\.com\/intent|api\.whatsapp\.com\/send|mailto:|tel:/i.test(href)) return false;
          return true;
        } catch {
          return false;
        }
      }

      function labelFor(a, href) {
        const bits = [
          a.innerText,
          a.textContent,
          a.getAttribute('aria-label'),
          a.getAttribute('title'),
          a.getAttribute('data-title'),
          a.querySelector('img')?.getAttribute('alt')
        ].map(clean).filter(Boolean);

        let label = bits.find(x => x.length >= 3 && !/^https?:\/\//i.test(x));

        if (!label) {
          try {
            const u = new URL(href);
            label = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.hostname)
              .replace(/[-_]+/g, ' ')
              .trim();
          } catch {}
        }

        if (!label) label = href;
        if (label.length > 90) label = label.slice(0, 87) + '...';
        return label;
      }

      const links=[]; const seen=new Set();

      for (const a of Array.from(document.querySelectorAll('main a[href], article a[href], .content a[href], .post a[href], body a[href]'))) {
        const href = a.href || a.getAttribute('href') || '';
        if (!goodLink(href)) continue;

        let normalized = href;
        try {
          const u = new URL(href);
          u.hash = '';
          normalized = u.toString();
        } catch {}

        if (seen.has(normalized)) continue;
        seen.add(normalized);

        links.push({ url: normalized, label: labelFor(a, normalized) });
        if (links.length >= limit) break;
      }

      return { title: clean(document.title||''), text: clean(best), links };
    }, Number(process.env.BROWSER_LINKS_LIMIT || 80));
    return { finalUrl: page.url() || safeUrl, title: data.title, text: clean(data.text), links: data.links || [] };
  } finally { await page.close().catch(()=>{}); }
}
async function screenshot(url, cookie='', fullPage=true) {
  const safeUrl = await assertPublicUrl(url); const browser = await getBrowser(); const page = await browser.newPage();
  try {
    await preparePage(page, cookie, safeUrl, { blockResources: false });
    await page.goto(safeUrl, { waitUntil: 'domcontentloaded', timeout: Number(process.env.BROWSER_TIMEOUT_MS || 30000) });
    await assertPublicUrl(page.url());
    await installUrduFont(page);
    await settlePage(page,{scroll:true});
    return await page.screenshot({ type: 'png', fullPage });
  } finally { await page.close().catch(()=>{}); }
}
async function pageToPdf(url, cookie='') {
  const safeUrl=await assertPublicUrl(url); const browser=await getBrowser(); const page=await browser.newPage();
  try {
    await preparePage(page,cookie,safeUrl,{blockResources:false});
    await page.goto(safeUrl,{waitUntil:'domcontentloaded',timeout:Number(process.env.PDF_PAGE_TIMEOUT_MS||45000)});
    await assertPublicUrl(page.url());
    await installUrduFont(page);
    await settlePage(page,{scroll:true});
    await new Promise(r=>setTimeout(r,Number(process.env.PDF_RENDER_WAIT_MS||1000)));
    await page.emulateMediaType('screen');
    return Buffer.from(await page.pdf({format:'A4',printBackground:true,preferCSSPageSize:true,margin:{top:'12mm',right:'10mm',bottom:'12mm',left:'10mm'}}));
  } finally { await page.close().catch(()=>{}); }
}
async function htmlToPdf(html) {
  const browser=await getBrowser(); const page=await browser.newPage();
  try {
    await page.setViewport({width:1000,height:1400,deviceScaleFactor:1});
    await page.setContent(String(html||''),{waitUntil:'domcontentloaded'}); await installUrduFont(page);
    await page.evaluate(()=>document.fonts?.ready).catch(()=>{});
    return Buffer.from(await page.pdf({format:'A4',printBackground:true,margin:{top:'14mm',right:'12mm',bottom:'14mm',left:'12mm'}}));
  } finally { await page.close().catch(()=>{}); }
}
async function closeBrowser() { if (!browserPromise) return; try { (await browserPromise).close(); } catch {} browserPromise = null; }
process.once('SIGINT', closeBrowser); process.once('SIGTERM', closeBrowser);
module.exports = { renderAndExtract, screenshot, pageToPdf, htmlToPdf, closeBrowser };
