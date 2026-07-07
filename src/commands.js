'use strict';
const { renderAndExtract, screenshot } = require('./browser');
const { normalizePossibleUrl } = require('./urlSafety');
const { getSession, setLinks, clearSession, sessionStats } = require('./linkStore');
const { sendText } = require('./text');
const { searchWeb } = require('./search');
const { exportResultsPdf, exportLinksPdfZip, exportLinksTextZip } = require('./pdfExport');
const { ytSearch, ytInfo, downloadYoutube } = require('./youtube');
function chunkText(session, reset) { if(reset) session.offset=0; const text=String(session.text||'').trim(); const start=session.offset||0; if(!text) return {chunk:'[No readable text found.]',remaining:false}; let end=Math.min(start+Number(process.env.BROWSER_MAX_REPLY_CHARS||3500), text.length); if(end<text.length){ const nl=text.lastIndexOf('\n',end), ur=text.lastIndexOf('۔',end), en=text.lastIndexOf('. ',end); if(nl>start+1000)end=nl; else if(ur>start+1000)end=ur+1; else if(en>start+1000)end=en+1;} session.offset=end; return {chunk:text.slice(start,end).trim(), remaining:end<text.length}; }
function formatLinks(links) { return links?.length ? '\n\n🔗 *Links*\n' + links.map((l,i)=>`${i+1}. ${l.label}`).join('\n') : ''; }
async function openAndScrape(sock,jid,url,msg){ const s=getSession(jid); await sendText(sock,jid,'⏳ Opening in headless browser...',msg); const page=await renderAndExtract(url,s.cookie); if(s.currentUrl){s.history.push(s.currentUrl); if(s.history.length>20)s.history.shift();} s.currentUrl=page.finalUrl; s.text=page.text; s.offset=0; setLinks(jid,page.links); const part=chunkText(s,true); await sendText(sock,jid,`🌐 *${page.title||'Web Page'}*\n${page.finalUrl}\n\n${part.chunk}${formatLinks(s.links)}\n\n${part.remaining?'➡️ Send *b more* for next part.':''}`,msg); }
async function handleBrowser(sock,jid,raw,msg){ const lower=raw.toLowerCase(); const s=getSession(jid); if(lower==='bhelp'||lower==='b help'){await sendText(sock,jid,'🌐 *Browser*\n• l site.com = collect links\n• b site.com = extract readable text\n• b1 / b2 = open a stored result\n• b more = continue text\n• b back = previous page\n• s site.com / s1 = screenshot\n• bcookie name=value / bcookie clear',msg); return true;} if(lower.startsWith('bcookie')){const arg=raw.replace(/^bcookie/i,'').trim(); if(arg.toLowerCase()==='clear'){s.cookie=''; await sendText(sock,jid,'✅ Cookie cleared.',msg);} else if(arg){if(arg.length>4096||/[\r\n]/.test(arg)){await sendText(sock,jid,'❌ Cookie is too long or contains invalid line breaks.',msg);return true;} s.cookie=arg; await sendText(sock,jid,'✅ Cookie saved in this temporary chat session.',msg);} else await sendText(sock,jid,s.cookie?'🍪 Cookie is set.':'🍪 No cookie set.',msg); return true;} const n=raw.match(/^b(\d+)$/i); if(n){ const link=s.links[Number(n[1])-1]; if(!link){await sendText(sock,jid,`❌ Link ${n[1]} not found. Run a search or collect links first.`,msg); return true;} await openAndScrape(sock,jid,link.url,msg); return true;} const bm=raw.match(/^b\s+(.+)$/i); if(!bm) return false; const arg=bm[1].trim(); if(['more','next','n'].includes(arg.toLowerCase())){ const part=chunkText(s,false); await sendText(sock,jid,`${part.chunk}\n\n${part.remaining?'➡️ Send *b more* for next part.':'✅ End.'}`,msg); return true;} if(['back','prev','previous'].includes(arg.toLowerCase())){ const prev=s.history.pop(); if(!prev) await sendText(sock,jid,'❌ No previous page.',msg); else await openAndScrape(sock,jid,prev,msg); return true;} if(/^\d+$/.test(arg)){ const link=s.links[Number(arg)-1]; if(!link) await sendText(sock,jid,`❌ Link ${arg} not found.`,msg); else await openAndScrape(sock,jid,link.url,msg); return true;} const target=normalizePossibleUrl(arg); if(!/^https?:\/\//i.test(target)){await sendText(sock,jid,'❌ Send a valid link. Example: b mukaalma.com',msg); return true;} await openAndScrape(sock,jid,target,msg); return true; }
async function handleLinks(sock,jid,raw,msg){ const s=getSession(jid); const pick=raw.match(/^l(\d+)$/i); let input=''; if(pick){const link=s.links[Number(pick[1])-1];if(!link){await sendText(sock,jid,`❌ Link ${pick[1]} not found.`,msg);return true;}input=link.url;}else{const m=raw.match(/^l\s+(.+)$/i);if(!m)return false;input=m[1];} const target=normalizePossibleUrl(input); if(!/^https?:\/\//i.test(target)){ await sendText(sock,jid,'❌ Use: l https://site.com, l mukaalma.com, or l1',msg); return true;} await sendText(sock,jid,'⏳ Mapping page links...',msg); const page=await renderAndExtract(target,s.cookie); setLinks(jid,page.links); await sendText(sock,jid,`🔎 *Links from* ${page.finalUrl}${formatLinks(getSession(jid).links)}\n\nUse: b1 for text, s1 for screenshot.`,msg); return true; }

function selectExportLinks(s) {
  return (Array.isArray(s.links) ? s.links : [])
    .filter(x => x && /^https?:\/\//i.test(String(x.url || '')))
    .slice(0, Math.max(1, Math.min(Number(process.env.BULK_LINKS_LIMIT || 10), 60)));
}

async function resolveBulkLinksInput(jid, raw, mode) {
  const s = getSession(jid);

  const indexed = raw.match(new RegExp(`^${mode}(\\d+)$`, 'i'));
  if (indexed) {
    const link = s.links[Number(indexed[1]) - 1];
    if (!link) return { error: `❌ Link ${indexed[1]} not found.` };

    const page = await renderAndExtract(link.url, s.cookie);
    setLinks(jid, page.links);

    return {
      title: page.title || link.label || link.url,
      sourceUrl: page.finalUrl || link.url,
      links: selectExportLinks(getSession(jid))
    };
  }

  const withArg = raw.match(new RegExp(`^${mode}\\s+(.+)$`, 'i'));
  if (withArg) {
    const target = normalizePossibleUrl(withArg[1].trim());

    if (!/^https?:\/\//i.test(target)) {
      return { error: `❌ Use: ${mode} https://site.com, ${mode}1, or ${mode}` };
    }

    const page = await renderAndExtract(target, s.cookie);
    setLinks(jid, page.links);

    return {
      title: page.title || target,
      sourceUrl: page.finalUrl || target,
      links: selectExportLinks(getSession(jid))
    };
  }

  return {
    title: s.lastSearchQuery || s.currentUrl || 'saved-links',
    sourceUrl: s.currentUrl || '',
    links: selectExportLinks(s)
  };
}

async function handleLinksPdfZip(sock, jid, raw, msg) {
  if (!/^lp(?:\d+|\s+.+)?$/i.test(raw)) return false;

  const s = getSession(jid);
  const resolved = await resolveBulkLinksInput(jid, raw, 'lp');

  if (resolved.error) {
    await sendText(sock, jid, resolved.error, msg);
    return true;
  }

  if (!resolved.links.length) {
    await sendText(sock, jid, '❌ No links found. First use: g topic, l site.com, or lp site.com', msg);
    return true;
  }

  await sendText(sock, jid, `📚 Creating PDF ZIP from ${resolved.links.length} links...`, msg);

  try {
    const exported = await exportLinksPdfZip(
      resolved.title,
      resolved.links,
      s.cookie,
      async (i, total, item) => {
        if (i === 1 || i === total || i % 5 === 0) {
          await sendText(sock, jid, `📄 PDF ${i}/${total}: ${item.label || item.title || item.url}`, msg).catch(() => {});
        }
      }
    );

    const maxBytes = Number(process.env.ZIP_MAX_BYTES || 95 * 1024 * 1024);

    if (exported.buffer.length > maxBytes) {
      throw new Error(`ZIP is ${(exported.buffer.length / 1024 / 1024).toFixed(1)} MB, above WhatsApp limit.`);
    }

    await sock.sendMessage(jid, {
      document: exported.buffer,
      mimetype: 'application/zip',
      fileName: `links-pdf-${safeFileName(resolved.title)}.zip`,
      caption: `📚 PDF ZIP\nCaptured: ${exported.added}/${resolved.links.length}${exported.skipped.length ? `\nSkipped: ${exported.skipped.length}` : ''}`
    }, { quoted: msg });
  } catch (e) {
    await sendText(sock, jid, `❌ LP error: ${e.message || e}`, msg);
  }

  return true;
}

async function handleLinksTextZip(sock, jid, raw, msg) {
  if (!/^bp(?:\d+|\s+.+)?$/i.test(raw)) return false;

  const s = getSession(jid);
  const resolved = await resolveBulkLinksInput(jid, raw, 'bp');

  if (resolved.error) {
    await sendText(sock, jid, resolved.error, msg);
    return true;
  }

  if (!resolved.links.length) {
    await sendText(sock, jid, '❌ No links found. First use: g topic, l site.com, or bp site.com', msg);
    return true;
  }

  await sendText(sock, jid, `📝 Creating TXT ZIP from ${resolved.links.length} links...`, msg);

  try {
    const exported = await exportLinksTextZip(
      resolved.title,
      resolved.links,
      s.cookie,
      async (i, total, item) => {
        if (i === 1 || i === total || i % 5 === 0) {
          await sendText(sock, jid, `📝 TXT ${i}/${total}: ${item.label || item.title || item.url}`, msg).catch(() => {});
        }
      }
    );

    const maxBytes = Number(process.env.ZIP_MAX_BYTES || 95 * 1024 * 1024);

    if (exported.buffer.length > maxBytes) {
      throw new Error(`ZIP is ${(exported.buffer.length / 1024 / 1024).toFixed(1)} MB, above WhatsApp limit.`);
    }

    await sock.sendMessage(jid, {
      document: exported.buffer,
      mimetype: 'application/zip',
      fileName: `links-text-${safeFileName(resolved.title)}.zip`,
      caption: `📝 TXT ZIP\nCaptured: ${exported.added}/${resolved.links.length}${exported.skipped.length ? `\nSkipped: ${exported.skipped.length}` : ''}`
    }, { quoted: msg });
  } catch (e) {
    await sendText(sock, jid, `❌ BP error: ${e.message || e}`, msg);
  }

  return true;
}

async function handleScreenshot(sock,jid,raw,msg){ const s=getSession(jid); let target=''; const n=raw.match(/^s(\d+)$/i); if(n){ const link=s.links[Number(n[1])-1]; if(!link){await sendText(sock,jid,`❌ Link ${n[1]} not found.`,msg); return true;} target=link.url; } else { const m=raw.match(/^s\s+(.+)$/i); if(!m) return false; target=normalizePossibleUrl(m[1]); } if(!/^https?:\/\//i.test(target)){ await sendText(sock,jid,'❌ Use: s link or s1',msg); return true;} await sendText(sock,jid,'📸 Capturing screenshot...',msg); const buf=await screenshot(target,s.cookie,true); await sock.sendMessage(jid,{ image: buf, caption:`📸 ${target}`}, {quoted:msg}); return true; }

function fmtDuration(x) {
  if (!x) return 'Unknown';
  if (typeof x === 'string') return x;
  const sec = Number(x || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), ss = sec % 60;
  return h ? `${h}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}` : `${m}:${String(ss).padStart(2,'0')}`;
}
function formatYtResults(items) {
  if (!items.length) return 'No YouTube results found.';
  return items.map((v,i) => {
    const title = v.title || 'Untitled';
    const channel = v.channel || v.uploader || 'Unknown channel';
    const dur = v.duration_string || fmtDuration(v.duration);
    const url = v.webpage_url || v.url || '';
    return `${i+1}. ${title}\n   ${channel} • ${dur}\n   ${url}`;
  }).join('\n\n');
}
async function handleYoutube(sock,jid,raw,msg){
  const s=getSession(jid);
  if (/^ythelp$/i.test(raw)) {
    await sendText(sock,jid,'▶️ *YouTube navigator*\n\n• yt anatomy lecture = search\n• yt10 anatomy lecture = 10 results\n• y1 / yt1 = metadata\n• yd1 = download selected result\n• yd YouTubeURL = direct download\n\nDownloads are single-video only, capped at 1 GiB, and intended for media you own or may download.',msg);
    return true;
  }
  const downloadPick=raw.match(/^yd(\d+)(?:\s+(144|240|360|480|720|1080))?$/i); const downloadDirect=raw.match(/^yd\s+(https?:\/\/\S+)(?:\s+(144|240|360|480|720|1080))?$/i);
  if(downloadPick||downloadDirect){
    const item=downloadPick?(s.ytResults||[])[Number(downloadPick[1])-1]:null;
    const url=downloadDirect?downloadDirect[1]:(item?.webpage_url||item?.url);
    const selectedHeight = downloadDirect
      ? (downloadDirect[2] || process.env.YT_DEFAULT_HEIGHT || 360)
      : (downloadPick[2] || process.env.YT_DEFAULT_HEIGHT || 360);

    if(!url){
      await sendText(sock,jid,'❌ YouTube result not found. Search with yt topic first.',msg);
      return true;
    }

    await sendText(sock,jid,`⬇️ Downloading ${selectedHeight}p and merging media...`,msg);

    let media;
    try{
      media=await downloadYoutube(url, selectedHeight);
      await sock.sendMessage(
        jid,
        {
          document:{url:media.file},
          mimetype:media.mime,
          fileName:media.fileName,
          caption:`▶️ ${media.title}\nTarget: ${media.height || selectedHeight}p\n${(media.size/1024/1024).toFixed(1)} MB`
        },
        {quoted:msg}
      );
    }catch(e){
      await sendText(sock,jid,`❌ YouTube download error: ${e.message||e}`,msg);
    }finally{
      await media?.cleanup?.();
    }
    return true;
  }
  const pick = raw.match(/^(?:y|yt)(\d+)$/i);
  if (pick) {
    const n=Number(pick[1]); const list=s.ytResults || []; const item=list[n-1];
    if(!item){ await sendText(sock,jid,`❌ YouTube result ${n} not found. Use: yt search words`,msg); return true; }
    await sendText(sock,jid,'⏳ Fetching selected YouTube metadata...',msg);
    try{ const info=await ytInfo(item.webpage_url || item.url); await sendText(sock,jid,`▶️ *${info.title||item.title||'Video'}*\nChannel: ${info.channel||info.uploader||item.channel||'Unknown'}\nDuration: ${info.duration_string||fmtDuration(info.duration)||item.duration_string||'Unknown'}\nViews: ${info.view_count || item.view_count || 'Unknown'}\nURL: ${info.webpage_url||item.webpage_url||item.url}\n\nUse the URL with external player/download tools if permitted.`,msg); }
    catch(e){ await sendText(sock,jid,`❌ YouTube metadata error: ${e.message||e}`,msg); }
    return true;
  }
  const direct = raw.match(/^y(?:t)?\s+(https?:\/\/\S+)$/i);
  if (direct) {
    const url=direct[1].trim(); await sendText(sock,jid,'⏳ Fetching video metadata...',msg);
    try{ const info=await ytInfo(url); await sendText(sock,jid,`▶️ *${info.title||'Video'}*\nChannel: ${info.channel||info.uploader||'Unknown'}\nDuration: ${info.duration_string||fmtDuration(info.duration)}\nURL: ${info.webpage_url||url}\n\nNote: metadata only.`,msg); }
    catch(e){await sendText(sock,jid,`❌ YouTube metadata error: ${e.message||e}`,msg);} return true;
  }
  const search = raw.match(/^yt(\d{1,2})?\s+(.+)$/i);
  if (search) {
    const count = search[1] ? Number(search[1]) : 10; const query = search[2].trim();
    await sendText(sock,jid,`🔎 Searching YouTube for: ${query}`,msg);
    try{ const results=await ytSearch(query,count); s.ytResults=results; await sendText(sock,jid,`▶️ *YouTube results*\n\n${formatYtResults(results)}\n\nReply *y1* / *yt1* for selected result metadata.`,msg); }
    catch(e){ await sendText(sock,jid,`❌ YouTube search error: ${e.message||e}`,msg); }
    return true;
  }
  const old = raw.match(/^y\s+(.+)$/i);
  if (old && !/^https?:\/\//i.test(old[1].trim())) {
    await sendText(sock,jid,`🔎 Searching YouTube for: ${old[1].trim()}`,msg);
    try{ const results=await ytSearch(old[1].trim(),10); s.ytResults=results; await sendText(sock,jid,`▶️ *YouTube results*\n\n${formatYtResults(results)}\n\nReply *y1* / *yt1* for selected result metadata.`,msg); }
    catch(e){ await sendText(sock,jid,`❌ YouTube search error: ${e.message||e}`,msg); }
    return true;
  }
  return false;
}
function formatSearchResults(query,results,errors) {
  if(!results.length) return `🔎 *Research search*\nQuery: ${query}\n\nNo results found.${errors.length?'\nProviders: '+errors.join('; '):''}`;
  const providerNames={google_puppeteer:'Google Puppeteer',google_html:'Google Web',google:'Google CSE',brave:'Brave',duckduckgo:'DuckDuckGo'};
  const lines=results.map((x,i)=>`*${i+1}. ${x.title}*\n${x.url}${x.description?`\n_${x.description.slice(0,240)}_`:''}\nSource: ${providerNames[x.source]||x.source}`);
  return `🔎 *Research Matrix*\nQuery: ${query}\nResults: ${results.length}\n\n${lines.join('\n\n')}\n\n*Actions:* b1 read • s1 capture • l1 collect links`;
}
function normalizedSearchQuery(input){const raw=String(input||'').trim().slice(0,300);try{const possible=/^https?:\/\//i.test(raw)?raw:`https://${raw}`;const url=new URL(possible);if(raw.includes('.')&&!/\s/.test(raw))return {display:raw,query:`site:${url.hostname}${url.pathname==='/'?'':` ${url.pathname}`}`};}catch{}return {display:raw,query:raw};}
function safeFileName(value){return String(value||'research').replace(/[^a-z0-9._-]+/gi,'-').replace(/^-+|-+$/g,'').slice(0,70)||'research';}
async function handleSearchPdf(sock,jid,raw,msg){const match=raw.match(/^gp(?:\s+(.+))?$/i);if(!match)return false;const s=getSession(jid);let results=s.searchResults||[];let display=s.lastSearchQuery||'saved-search';if(match[1]){const normalized=normalizedSearchQuery(match[1]);display=normalized.display;await sendText(sock,jid,`🔎 Searching Google-style results for PDF export: ${display}`,msg);const found=await searchWeb(normalized.query,Number(process.env.PDF_RESULTS_LIMIT||8));results=found.results;s.searchResults=results;s.lastSearchQuery=display;setLinks(jid,results);}if(!results.length){await sendText(sock,jid,'❌ No search results to export. Use: gp topic or website.com',msg);return true;}const limit=Math.max(1,Math.min(Number(process.env.PDF_RESULTS_LIMIT||8),12));const selected=results.slice(0,limit);await sendText(sock,jid,`📚 Rendering ${selected.length} result pages into one PDF. Blocked pages will be skipped.`,msg);try{const exported=await exportResultsPdf(display,selected,s.cookie);const maxBytes=Number(process.env.PDF_MAX_BYTES||95*1024*1024);if(exported.buffer.length>maxBytes)throw new Error(`Merged PDF is ${(exported.buffer.length/1024/1024).toFixed(1)} MB, above the configured delivery limit.`);await sock.sendMessage(jid,{document:exported.buffer,mimetype:'application/pdf',fileName:`research-${safeFileName(display)}.pdf`,caption:`📚 ${display}\nPages captured: ${exported.added}/${selected.length}${exported.skipped.length?`\nSkipped: ${exported.skipped.length}`:''}`},{quoted:msg});}catch(e){await sendText(sock,jid,`❌ PDF export error: ${e.message||e}`,msg);}return true;}
async function handleSearch(sock,jid,raw,msg) {
  const match=raw.match(/^(?:g|search|research)\s+(.+)$/i); if(!match) return false;
  const normalized=normalizedSearchQuery(match[1]); if(normalized.query.length<2){await sendText(sock,jid,'❌ Search query is too short.',msg);return true;}
  await sendText(sock,jid,`⏳ Searching Google-style web results for: ${normalized.display}`,msg);
  const {results,errors}=await searchWeb(normalized.query,Number(process.env.SEARCH_RESULTS_LIMIT||8));
  const s=getSession(jid); s.searchResults=results; s.lastSearchQuery=normalized.display; setLinks(jid,results);
  await sendText(sock,jid,formatSearchResults(normalized.display,results,errors),msg); return true;
}
async function handleSystem(sock,jid,raw,msg) {
  const lower=raw.toLowerCase();
  if(lower==='reset'||lower==='clear session'){clearSession(jid);await sendText(sock,jid,'✅ Temporary browser, search, cookie, and YouTube session cleared.',msg);return true;}
  if(lower==='status'){const s=getSession(jid),stats=sessionStats();await sendText(sock,jid,`🟢 *Bot status*\nVersion: 2.1.0\nSession links: ${s.links.length}\nSearch results: ${s.searchResults.length}\nYouTube results: ${s.ytResults.length}\nActive chats: ${stats.active}/${stats.limit}\nPDF export: ready\nYouTube cap: 1 GiB`,msg);return true;}
  return false;
}
async function handleCommand(sock,jid,body,msg){ const raw=String(body||'').trim(); if(!raw) return false; if(['help','menu'].includes(raw.toLowerCase())){await sendText(sock,jid,'🚀 *Research Navigator 2.1*\n\n*Google-style research*\ng topic = web results\ng website.com = site results\ngp topic = merged result-pages PDF\ngp = export current results\n\n*Explore*\nb1 read • s1 capture • l1 map links\nb more / b back = navigate\n\n*YouTube*\nyt topic = search • y1 = metadata\nyd1 = download, maximum 1 GiB\n\n*Control*\nstatus • reset • bhelp • ythelp',msg); return true;} return await handleSystem(sock,jid,raw,msg) || await handleSearchPdf(sock,jid,raw,msg) || await handleSearch(sock,jid,raw,msg) || await handleLinksPdfZip(sock,jid,raw,msg) || await handleLinksTextZip(sock,jid,raw,msg) || await handleBrowser(sock,jid,raw,msg) || await handleLinks(sock,jid,raw,msg) || await handleScreenshot(sock,jid,raw,msg) || await handleYoutube(sock,jid,raw,msg); }
module.exports = { handleCommand, setBrowserLinks: setLinks };
