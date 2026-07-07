'use strict';
function extractTextFromMessage(msg) {
  const m = msg && msg.message ? msg.message : msg || {};
  return (
    m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption ||
    m.videoMessage?.caption || m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedButtonId || m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.singleSelectReply?.selectedRowId ||
    m.templateButtonReplyMessage?.selectedId || ''
  );
}
async function sendText(sock, jid, text, quotedMsg) {
  return sock.sendMessage(jid, { text: String(text || '') }, quotedMsg ? { quoted: quotedMsg } : {});
}
module.exports = { extractTextFromMessage, sendText };
