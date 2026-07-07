'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {mediaMime}=require('../src/youtube');

test('maps common media extensions to WhatsApp MIME types',()=>{
  assert.equal(mediaMime('/tmp/video.mp4'),'video/mp4');
  assert.equal(mediaMime('/tmp/audio.m4a'),'audio/mp4');
  assert.equal(mediaMime('/tmp/file.bin'),'application/octet-stream');
});
