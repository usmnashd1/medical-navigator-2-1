'use strict';
const sessions = new Map();
const MAX_SESSIONS = Math.max(10, Number(process.env.MAX_CHAT_SESSIONS || 500));
function pruneSessions() {
  if (sessions.size < MAX_SESSIONS) return;
  const oldest = [...sessions.entries()].sort((a,b) => a[1].touchedAt - b[1].touchedAt).slice(0, Math.max(1, Math.ceil(MAX_SESSIONS * 0.1)));
  oldest.forEach(([key]) => sessions.delete(key));
}
function getSession(jid) { const key=String(jid||'default'); if(!sessions.has(key)) { pruneSessions(); sessions.set(key,{links:[],currentUrl:null,text:'',offset:0,cookie:'',history:[],ytResults:[],searchResults:[],createdAt:Date.now(),touchedAt:Date.now()}); } const session=sessions.get(key); session.touchedAt=Date.now(); return session; }
function cleanLabel(label, fallback) { let x=String(label||'').replace(/\s+/g,' ').trim(); if(!x) x=fallback||'Link'; if(x.length>90)x=x.slice(0,87)+'...'; return x; }
function setLinks(jid, links) { const s=getSession(jid); s.links=(Array.isArray(links)?links:[]).map(item => typeof item === 'string' ? {url:item,label:item} : {url:String(item.url||item.href||item.link||''), label:cleanLabel(item.label||item.title||item.text||item.name, item.url||item.href||item.link)}).filter(x=>/^https?:\/\//i.test(x.url)).slice(0, Number(process.env.BROWSER_LINKS_LIMIT || 80)); return s.links.length; }
function clearSession(jid) { return sessions.delete(String(jid||'default')); }
function sessionStats() { return { active: sessions.size, limit: MAX_SESSIONS }; }
module.exports = { getSession, setLinks, clearSession, sessionStats };
