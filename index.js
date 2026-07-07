'use strict';
require('dotenv').config?.();
const makeWASocket = require('@whiskeysockets/baileys').default;
const { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const P = require('pino');
const qrcode = require('qrcode-terminal');
const { extractTextFromMessage } = require('./src/text');
const { handleCommand } = require('./src/commands');
const { closeBrowser } = require('./src/browser');
const { startHealthServer, stopHealthServer } = require('./src/health');
let activeSocket = null;
let reconnectTimer = null;
let reconnectAttempts = 0;
let shuttingDown = false;
async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth');
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({ version, auth: state, printQRInTerminal: false, logger: P({ level: process.env.LOG_LEVEL || 'warn' }), browser: ['Research Navigator','Chrome','2.0.0'], markOnlineOnConnect: false, syncFullHistory: false });
  activeSocket = sock;
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async update => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) { qrcode.generate(qr, { small: true }); console.log('Scan QR above, or set PAIRING_PHONE for pairing code.'); }
    if (connection === 'close') { const code = new Boom(lastDisconnect?.error)?.output?.statusCode; const shouldReconnect = !shuttingDown && code !== DisconnectReason.loggedOut; console.log('Connection closed. reconnect:', shouldReconnect); if (shouldReconnect && !reconnectTimer) { const delay=Math.min(30000,1000*(2**Math.min(reconnectAttempts++,5))); reconnectTimer=setTimeout(()=>{reconnectTimer=null;startBot().catch(console.error);},delay); } }
    if (connection === 'open') { reconnectAttempts=0; console.log('WhatsApp connected'); }
  });
  if (!state.creds.registered && process.env.PAIRING_PHONE) {
    setTimeout(async () => console.log('Pairing code:', await sock.requestPairingCode(process.env.PAIRING_PHONE.replace(/\D/g,''))), 3000);
  }
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const msg = messages && messages[0]; if (!msg || !msg.message || msg.key.fromMe) return;
    const jid = msg.key.remoteJid; if(!jid || jid==='status@broadcast') return; const body = extractTextFromMessage(msg);
    try { await handleCommand(sock, jid, body, msg); } catch (e) { console.error(e); await sock.sendMessage(jid, { text: `❌ Error: ${e.message || e}` }, { quoted: msg }); }
  });
}
async function shutdown(signal) { shuttingDown=true; console.log(`${signal}: shutting down`); if(reconnectTimer)clearTimeout(reconnectTimer); try{activeSocket?.end?.(new Error('shutdown'));}catch{} await Promise.all([closeBrowser(),stopHealthServer()]); process.exit(0); }
process.once('SIGINT',()=>shutdown('SIGINT')); process.once('SIGTERM',()=>shutdown('SIGTERM'));
startHealthServer();
startBot().catch(err => { console.error('Fatal:', err); process.exit(1); });
