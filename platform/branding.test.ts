import assert from 'node:assert/strict';
import test from 'node:test';
import { maxStroops } from '../reconciliation/amount.ts';
import { validateExtras, validateProfile } from './branding.ts';
import { Problem } from './store.ts';

// One transparent pixel, for testing inline PNGs only.
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=';
const invalid = (error: unknown) => error instanceof Problem && error.status === 400;

test('profiles expose only public fields, normalize the prefix and preserve multiline addresses', () => {
  assert.deepEqual(validateProfile({ name: ' Studio ', login: 'private' }), {
    name: 'Studio', email: '', country: '', prefix: 'INV', address: '', terms: '', logo: '',
  });
  const profile = validateProfile({ name: 'Studio', prefix: 's24', email: 'office@example.test',
    country: 'Canada', address: 'Suite A\r\nOttawa', terms: 'Net 14', logo: png });
  assert.deepEqual(profile, { name: 'Studio', prefix: 'S24', email: 'office@example.test',
    country: 'Canada', address: 'Suite A\nOttawa', terms: 'Net 14', logo: png });
});

test('invalid public details and remote, malformed, oversized or disguised logos fail closed', () => {
  for (const patch of [{ name: ' ' }, { name: 'Joe\nDoe' }, { prefix: 'A/B' }, { prefix: 'x'.repeat(11) },
    { email: 'not-email' }, { terms: 12 }, { country: '\u0000' }, { address: 'x'.repeat(301) }]) {
    assert.throws(() => validateProfile({ name: 'Studio', ...patch }), invalid);
  }
  const svg = Buffer.from('<svg/>').toString('base64');
  for (const logo of ['https://example.test/logo.jpg', `data:image/svg+xml;base64,${svg}`,
    `data:image/png;base64,${svg}`, png.replace('png', 'jpeg'), png.slice(0, -4), png + 'A'.repeat(45000)]) {
    assert.throws(() => validateProfile({ name: 'Studio', logo }), invalid);
  }
});

test('legacy drafts retain exact subtotals; computed fields cannot be supplied by the client', () => {
  const defaults = validateExtras(undefined, maxStroops);
  assert.deepEqual(defaults, {
    extras: { billingAddress: '', terms: '', interval: '', discount: '0', tax: '0',
      subtotalStroops: String(maxStroops), discountStroops: '0', taxStroops: '0' },
    total: maxStroops,
  });
  assert.deepEqual(validateExtras({ subtotalStroops: '1', taxStroops: '100', total: '2' }, maxStroops), defaults);
});

test('round discounts half up before computing tax on the discounted base', () => {
  const { extras, total } = validateExtras({
    billingAddress: 'Buyer\nOffice', terms: ' Net 7 ', interval: 'monthly', discount: '10.00', tax: '25',
  }, 25n);
  assert.deepEqual(extras, { billingAddress: 'Buyer\nOffice', terms: 'Net 7', interval: 'monthly',
    discount: '10', tax: '25', subtotalStroops: '25', discountStroops: '3', taxStroops: '6' });
  assert.equal(total, 28n);
  assert.deepEqual(validateExtras(JSON.parse(JSON.stringify(extras)), 25n), { extras, total });
  assert.equal(validateExtras({ tax: '49.9999999' }, 1n).total, 1n);
  assert.equal(validateExtras({ tax: '50' }, 1n).total, 2n);
  assert.equal(validateExtras({ discount: '0.0000001', tax: '12.5' }, 9007199254740993n).total, 10133099151450518n);
});

test('reject invalid rates, zero or overflowing invoices and unsupported template intervals', () => {
  for (const value of ['-2', '.2', '1e2', '1.00000001', '100.0000001', '5%', [], 1.2, null]) {
    assert.throws(() => validateExtras({ discount: value }, 10n), invalid);
    assert.throws(() => validateExtras({ tax: value }, 10n), invalid);
  }
  for (const extras of [[], null, { interval: 'auto' }, { discount: '100' }, { billingAddress: 'x'.repeat(301) }]) {
    assert.throws(() => validateExtras(extras, 100n), invalid);
  }
  assert.throws(() => validateExtras({ discount: '50' }, 1n), invalid);
  assert.throws(() => validateExtras({ tax: '0.0000001' }, maxStroops), invalid);
  assert.throws(() => validateExtras({}, 0n), invalid);
});
