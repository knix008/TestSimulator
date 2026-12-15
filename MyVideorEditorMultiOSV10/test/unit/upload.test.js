import test from 'node:test';
import assert from 'node:assert/strict';
import { challengeOf, tagsOf, uploadServices, UPLOADS } from '../../src/features/upload.js';

test('tags are cut at commas and hashes, once each, within what the service takes', () => {
  assert.deepEqual(tagsOf('sea, summer trip #sun\n#sea, <b>'), ['sea', 'summer trip', 'sun', 'b']);
  const many = tagsOf(Array.from({ length: 90 }, (_, i) => `tag-${1000 + i}`).join(','));
  assert.ok(many.join(',').length <= 500 && many.length === 55, String(many.length));
});

test('the sign-in check is the one of RFC 7636, in hex for the service that wants it', async () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  assert.equal(await challengeOf(verifier, UPLOADS.youtube.account), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  assert.equal(await challengeOf(verifier, UPLOADS.tiktok.account), '13d31e961a1ad8ec2f16b10c4c982e0876a878ad6df144566ee1894acb70f9c3');
});

test('the browser offers only the services that let web pages in', () => {
  assert.deepEqual(uploadServices(false).map((s) => s.id), ['youtube', 'drive', 'vimeo']);
  assert.deepEqual(uploadServices(true).map((s) => s.id), ['youtube', 'drive', 'vimeo', 'tiktok']);
});
