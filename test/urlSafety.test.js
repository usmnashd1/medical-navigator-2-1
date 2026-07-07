'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizePossibleUrl,isPrivateIp,assertPublicUrl}=require('../src/urlSafety');

test('normalizes domain-like input',()=>assert.equal(normalizePossibleUrl('example.com/a'),'https://example.com/a'));
test('blocks private IPv4 and mapped IPv6',()=>{
  ['127.0.0.1','10.2.3.4','192.168.1.2','169.254.1.1','::1','::ffff:127.0.0.1'].forEach(ip=>assert.equal(isPrivateIp(ip),true,ip));
  assert.equal(isPrivateIp('8.8.8.8'),false);
});
test('blocks credentials in URLs before DNS lookup',async()=>{
  await assert.rejects(assertPublicUrl('https://user:pass@example.com'),/credentials/);
});
