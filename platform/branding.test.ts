import assert from 'node:assert/strict';
import test from 'node:test';
import { maxStroops } from '../reconciliation/amount.ts';
import { validateExtras, validateProfile } from './branding.ts';
import { adjustments, brandHeader, draftTotals, extraFields, invoiceNotes, profileForm, readExtras } from './public/branding.js';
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

const esc = (value: unknown) => String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const input = (name: string, label: string, attributes: string, value = '') =>
  `<label>${label}<input name="${name}" ${attributes} value="${esc(value)}"></label>`;

test('profile and draft forms preserve preferences, explicit blank terms and template choices', () => {
  const profile = { name: 'Bird & Sky', terms: 'Net 14', preferredAsset: 'USDC', logo: png };
  const form = profileForm(profile, { esc, input, icon: () => '' });
  assert.match(form, /data-form="profile"/);
  assert.match(form, /Bird &#38; Sky/);
  assert.match(form, /accept="image\/png,image\/jpeg"/);
  assert.match(form, /selected>USDC/);
  const fresh = extraFields(null, profile, { esc, input });
  assert.match(fresh, /Net 14/);
  assert.doesNotMatch(fresh, /name="(name|email|client|description|quantity|price|dueDate|asset)"/);
  const edit = extraFields({ extras: { interval: 'weekly', terms: '', billingAddress: '</textarea><img>' }, note: 'A "quoted" thank you' }, profile, { esc, input });
  assert.doesNotMatch(edit, /Net 14|<img>/);
  assert.match(edit, /value="weekly" selected/);
  assert.equal(edit.match(/name="note"/g)?.length, 1);
  assert.match(edit, /A &#34;quoted&#34; thank you/);
  assert.equal(extraFields(null, profile, { esc, input }).match(/name="note"/g)?.length, 1);
});

test('draft preview and server agree; checkout shows escaped details and asset-specific amounts, not private recurrence', () => {
  const form = { elements: {
    extraDiscount: { value: ' 10 ' }, extraTax: { value: '5' }, extraInterval: { value: 'monthly' },
    extraBilling: { value: 'Client <HQ>' }, extraTerms: { value: 'Net 7' },
  } };
  const { extras, total } = validateExtras(readExtras(form), 100000000n);
  const draft = draftTotals(form, 100000000n);
  assert.equal(draft.total, total);
  assert.equal(draft.amounts.subtotalStroops, '100000000');
  assert.equal(draft.amounts.discountStroops, '10000000');
  assert.equal(draft.amounts.taxStroops, '4500000');
  assert.equal(draft.amounts.discount, '10');
  assert.equal(draft.amounts.tax, '5');
  const bill = { extras, asset: 'USDC', profile: { name: 'A&B', address: '<street>', logo: png } };
  const avatar = () => 'fallback';
  const money = (value: string, asset: string) => `${value} ${asset}`;
  const header = brandHeader(bill, { esc, avatar });
  assert.ok(header.includes(png));
  assert.match(header, /A&#38;B/);
  assert.doesNotMatch(header, /fallback|<street>/);
  const notes = invoiceNotes(bill, { esc });
  assert.match(notes.billing, /Client &#60;HQ&#62;/);
  assert.match(notes.terms, /Net 7/);
  assert.doesNotMatch(notes.billing + notes.terms, /monthly|Billing address/);
  assert.equal(invoiceNotes({ extras: { terms: 'Net 7' } }, { esc }).billing, '');
  assert.equal(invoiceNotes({ extras: { billingAddress: 'HQ' } }, { esc }).terms, '');
  const detail = adjustments(bill, { money, esc });
  assert.match(detail, /Subtotal.*100000000 USDC.*Discount \(10%\).*−10000000 USDC.*Tax \(5%\).*4500000 USDC/);
  assert.doesNotMatch(detail, /94500000/);
  assert.equal(adjustments({}, { money, esc }), '');
  assert.deepEqual(invoiceNotes({}, { esc }), { billing: '', terms: '' });
  assert.match(brandHeader({ merchant: { name: 'Legacy' } }, { esc, avatar }), /fallback.*Legacy/s);
});
