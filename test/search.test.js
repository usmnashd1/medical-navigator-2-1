'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {decodeHtml,decodeGoogleHref,normalizeResult,parseGoogleHtml,parseDuckDuckGoHtml}=require('../src/search');

test('decodeHtml removes markup and decodes entities',()=>assert.equal(decodeHtml('<b>A &amp; B</b>'),'A & B'));
test('normalizeResult rejects unsafe schemes and strips trackers',()=>{
  assert.equal(normalizeResult({url:'javascript:alert(1)',title:'x'},'test'),null);
  const result=normalizeResult({url:'https://example.com/a?utm_source=x&id=7',title:'Example'},'test');
  assert.equal(result.url,'https://example.com/a?id=7');
});
test('DuckDuckGo HTML parser returns normalized results',()=>{
  const html='<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpaper">Useful &amp; Safe</a><a class="result__snippet">A concise result.</a></div>';
  const results=parseDuckDuckGoHtml(html,5);
  assert.equal(results.length,1); assert.equal(results[0].title,'Useful & Safe'); assert.equal(results[0].url,'https://example.com/paper');
});
test('Google HTML parser decodes result links and snippets',()=>{
  const html='<div class="g"><a href="/url?q=https%3A%2F%2Fexample.com%2Fpaper%3Futm_source%3Dg"><h3>Example Paper</h3></a><div class="VwiC3b">Useful abstract text.</div></div>';
  const results=parseGoogleHtml(html,5);
  assert.equal(results.length,1); assert.equal(results[0].source,'google_html'); assert.equal(results[0].url,'https://example.com/paper');
  assert.equal(decodeGoogleHref('/url?q=https%3A%2F%2Fexample.org'),'https://example.org');
});
test('Google HTML parser identifies blocking pages',()=>assert.throws(()=>parseGoogleHtml('Our systems have detected unusual traffic'),/blocked/));
