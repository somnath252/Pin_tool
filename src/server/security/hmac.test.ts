import test from 'node:test';
import assert from 'node:assert/strict';
import { createSignedProxyUrl, verifyStreamSignature } from './hmac';

test('HMAC stream signer produces verifiable 10-minute URLs and rejects tampered/expired tokens', () => {
  const secret = 'test-secret-key-for-unit-tests-only';
  const now = 1_765_000_000_000;
  const target = 'https://i.pinimg.com/originals/89/42/31/894231094812.jpg';

  const signed = createSignedProxyUrl(target, 'ceramic.jpg', now, secret);
  const qs = new URLSearchParams(signed.split('?')[1]);

  const u = qs.get('u')!;
  const exp = qs.get('exp')!;
  const sig = qs.get('sig')!;

  // Valid within 10 min
  const valid = verifyStreamSignature(u, exp, sig, now + 60_000, secret);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.target, target);
  }

  // Tampered signature
  const tampered = verifyStreamSignature(u, exp, 'a'.repeat(64), now + 60_000, secret);
  assert.equal(tampered.ok, false);
  if (!tampered.ok) {
    assert.equal(tampered.code, 'error.stream.invalid_signature');
  }

  // Expired after 10 min + 1 sec
  const expired = verifyStreamSignature(u, exp, sig, now + 601_000, secret);
  assert.equal(expired.ok, false);
  if (!expired.ok) {
    assert.equal(expired.code, 'error.stream.expired');
  }
});
