'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, readdir, stat, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { existsSync } = require('node:fs');

const execFileAsync = promisify(execFile);

function getCookiesArgs() {
  const cookiePath = process.env.YT_COOKIES_PATH || '/home/runner/workspace/cookies.txt';

  if (cookiePath && existsSync(cookiePath)) {
    return ['--cookies', cookiePath];
  }

  return [];
}


function ytDlpCommand() {
  return process.env.YT_DLP_BIN || '/home/runner/workspace/.bin/yt-dlp';
}

async function runYtDlp(args, timeout = 60000) {
  const bin = ytDlpCommand();

  const common = [
    '--ignore-config',
    '--no-check-certificate',
    '--force-ipv4',
    '--socket-timeout', '30',
    '--retries', '10',
    '--fragment-retries', '10',
    '--extractor-retries', '10',
    '--http-chunk-size', '10M',
    '--user-agent', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
    '--add-header', 'Accept-Language: en-US,en;q=0.9',
    '--add-header', 'Referer: https://www.youtube.com/',
    '--remote-components', 'ejs:github',
    '--js-runtimes', `node:${process.env.NODE_PATH_FOR_YTDLP || '/nix/store/7rs1fjfcrp8lg2h5j3g9mx5wq3bqlgmk-nodejs-20.20.0/bin/node'}`
  ];

  try {
    const res = await execFileAsync(
      bin,
      [...common, ...getCookiesArgs(), ...args],
      {
        timeout,
        maxBuffer: 100 * 1024 * 1024,
        env: process.env
      }
    );

    return res.stdout || '';
  } catch (e) {
    const msg = String(e.stderr || e.stdout || e.message || e).trim();
    throw new Error(msg || 'yt-dlp failed');
  }
}

async function ytSearch(query, count = 10) {
  const q = String(query || '').trim();
  const n = Math.max(1, Math.min(Number(count || 10), 20));

  const out = await runYtDlp([
    '--dump-json',
    '--flat-playlist',
    '--no-warnings',
    '--skip-download',
    '--ignore-errors',
    `ytsearch${n}:${q}`
  ], 120000);

  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      try { return JSON.parse(line); }
      catch { return null; }
    })
    .filter(Boolean)
    .map(v => ({
      title: v.title,
      url: v.webpage_url || v.url || (v.id ? `https://www.youtube.com/watch?v=${v.id}` : ''),
      webpage_url: v.webpage_url || v.url || (v.id ? `https://www.youtube.com/watch?v=${v.id}` : ''),
      channel: v.channel || v.uploader,
      uploader: v.uploader,
      duration: v.duration,
      duration_string: v.duration_string,
      view_count: v.view_count,
      upload_date: v.upload_date
    }))
    .filter(v => v.webpage_url);
}

async function ytInfo(url) {
  const out = await runYtDlp([
    '--dump-single-json',
    '--no-warnings',
    '--skip-download',
    '--no-playlist',
    '--extractor-args', 'youtube:player_client=android,ios,web',
    url
  ], 120000);

  return JSON.parse(out);
}


function normalizeHeight(value) {
  const h = Number(value || process.env.YT_DEFAULT_HEIGHT || 360);
  const allowed = [144, 240, 360, 480, 720, 1080];

  if (allowed.includes(h)) return h;
  if (h <= 144) return 144;
  if (h <= 240) return 240;
  if (h <= 360) return 360;
  if (h <= 480) return 480;
  if (h <= 720) return 720;
  return 1080;
}

function formatForHeight(height) {
  const h = normalizeHeight(height);

  return [
    `bv*[ext=mp4][height<=${h}]+ba[ext=m4a]`,
    `bv*[height<=${h}]+ba`,
    `b[ext=mp4][height<=${h}]`,
    `best[height<=${h}]`,
    '18',
    'best'
  ].join('/');
}

function mediaMime(file) {
  const ext = path.extname(file).toLowerCase();

  return {
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.m4a': 'audio/mp4',
    '.mp3': 'audio/mpeg',
    '.opus': 'audio/ogg'
  }[ext] || 'application/octet-stream';
}

async function pickDownloadedFile(dir) {
  const files = await readdir(dir).catch(() => []);
  const stats = [];

  for (const f of files) {
    const full = path.join(dir, f);
    try {
      const st = await stat(full);
      if (st.isFile() && st.size > 0) {
        stats.push({ file: full, size: st.size });
      }
    } catch {}
  }

  stats.sort((a, b) => b.size - a.size);
  return stats[0]?.file || '';
}

async function downloadYoutube(url, preferredHeight) {
  const maxBytes = Number(process.env.YT_DOWNLOAD_MAX_BYTES || 95000000);

  let info = {};
  try {
    info = await ytInfo(url);
  } catch {}

  const dir = await mkdtemp(path.join(os.tmpdir(), 'rn-yt-'));
  const output = path.join(dir, '%(title).80B-%(id)s.%(ext)s');

  const wantedHeight = normalizeHeight(preferredHeight);

  const attempts = [
    {
      name: `${wantedHeight}p android`,
      client: 'android',
      format: formatForHeight(wantedHeight)
    },
    {
      name: `${wantedHeight}p ios`,
      client: 'ios',
      format: formatForHeight(wantedHeight)
    },
    {
      name: `${wantedHeight}p web_safari`,
      client: 'web_safari',
      format: formatForHeight(wantedHeight)
    },
    {
      name: `${wantedHeight}p tv_embedded`,
      client: 'tv_embedded',
      format: formatForHeight(wantedHeight)
    },
    {
      name: '360p fallback',
      client: 'android',
      format: formatForHeight(360)
    },
    {
      name: 'format 18 fallback',
      client: 'android',
      format: '18/best[ext=mp4][height<=360]/best[height<=360]/best'
    }
  ];

  let lastError = '';

  try {
    for (const attempt of attempts) {
      const name = Array.isArray(attempt) ? attempt[0] : attempt.name;
      const client = Array.isArray(attempt) ? attempt[1] : attempt.client;
      const format = Array.isArray(attempt) ? attempt[2] : attempt.format;
      try {
        const stdout = await runYtDlp([
          '--no-playlist',
          '--no-warnings',
          '--newline',
          '--no-part',
          '--check-formats',
          '--max-filesize', String(maxBytes),
          '--extractor-args', `youtube:player_client=${client}`,
          '--format', format,
          '--merge-output-format', 'mp4',
          '--concurrent-fragments', '1',
          '--restrict-filenames',
          '--print', 'after_move:filepath',
          '--output', output,
          url
        ], Number(process.env.YT_DOWNLOAD_TIMEOUT_MS || 1800000));

        let file = stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) || '';

        if (!file || !path.isAbsolute(file)) {
          file = await pickDownloadedFile(dir);
        }

        if (!file) {
          throw new Error(`${name}: no file produced`);
        }

        const st = await stat(file);

        if (st.size > maxBytes) {
          throw new Error(`${name}: file too large`);
        }

        return {
          file,
          fileName: path.basename(file),
          mime: mediaMime(file),
          size: st.size,
          title: info.title || path.basename(file),
          height: wantedHeight,
          cleanup: () => rm(dir, { recursive: true, force: true })
        };
      } catch (e) {
        lastError = `${name}: ${e.message || String(e)}`;
      }
    }

    throw new Error(lastError || 'All YouTube download attempts failed');
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}

module.exports = {
  runYtDlp,
  ytSearch,
  ytInfo,
  downloadYoutube,
  mediaMime
};
