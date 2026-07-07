# Medical Navigator 2.1

A Replit-ready WhatsApp research assistant for Node.js 20. It combines multi-provider web search, safe browser extraction, screenshots, link exploration, PDF export, and YouTube metadata for medical and academic research workflows.

## Capabilities

- `g topic`: parse public Google web results, then continue through Google CSE, Brave, and DuckDuckGo fallbacks
- `g website.com`: search results from a specific website
- `gp topic`: render every returned result page, merge the successful captures, and send one PDF
- `gp`: export the current search result set as one PDF
- `b URL`, `b1`, `b more`, `b back`: extract and navigate readable page text
- `l URL`, `l1`: map links from a page or stored search result
- `s URL`, `s1`: capture a full-page screenshot
- `yt topic`, `yt5 topic`, `y1`: YouTube search and metadata through system `yt-dlp`
- `yd1`, `yd URL`: download one authorized YouTube item, capped at 1 GiB
- `bcookie ...`: temporary per-chat cookies for sites the user is authorized to access
- `status`, `reset`: session diagnostics and privacy controls

## Replit setup

1. Upload the project and open its Shell.
2. Run `npm install`.
3. Run `npm run verify`.
4. Start with `npm start` and scan the WhatsApp QR code.

Replit installs Chromium, FFmpeg, and `yt-dlp` through `replit.nix`. The bot uses `puppeteer-core`, so npm does not download another browser.

The process exposes `/health` on `PORT`. Set `SELF_PING_URL` to the deployed public `/health` URL for an optional four-minute self-ping. WhatsApp disconnections use bounded exponential auto-reconnect independently of the health loop.

Google Noto Nastaliq Urdu is bundled at `assets/fonts/NotoNastaliqUrdu.ttf` and injected into Urdu/RTL browser pages and generated PDF covers. Replit also installs Noto font packages as a system fallback, so Urdu search terms, screenshots, and `gp` documents render consistently.

## Optional search providers

Public Google HTML and DuckDuckGo require no key but may be blocked or change markup. For stable results, configure either official provider in Secrets:

```env
GOOGLE_API_KEY=
GOOGLE_CSE_ID=
BRAVE_SEARCH_API_KEY=
```

## Security model

The browser allows only HTTP(S), blocks local/private DNS destinations, rechecks top-level redirects, rejects credential-bearing URLs, bounds in-memory chat sessions, and keeps AI auto-replies disabled. Google scraping does not bypass CAPTCHA or anti-bot controls. Search, PDF, and YouTube failures are isolated rather than crashing the bot.

`gp` is intentionally bounded by `PDF_RESULTS_LIMIT` and `PDF_MAX_BYTES` to protect Replit memory and WhatsApp delivery. YouTube downloads are single-video only and have a non-increasable 1 GiB hard ceiling in code; actual WhatsApp or Replit limits may be lower.

For public deployment, add an owner/admin allow-list, per-user rate limits, persistent audit logs with secret redaction, and durable encrypted session storage.
