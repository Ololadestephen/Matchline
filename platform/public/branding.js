export const logoLimit = 44000;
export const logoEdge = 256;
export const intervals = ['', 'weekly', 'monthly', 'quarterly', 'yearly'];

// Shared by the live draft preview and the server. Round each adjustment once,
// to the nearest stroop, and tax only the balance after the rounded discount.
/** @param {bigint} subtotal */
export function calculateAdjustments(subtotal, discount = '', tax = '') {
  const denominator = 100n * 10000000n;
  /** @param {bigint} base */
  function adjustment(base, value, label) {
    const error = `Enter ${label} from 0 to 100% with up to 7 decimal places.`;
    if (typeof value !== 'string' || (value && !/^\d{1,3}(\.\d{1,7})?$/.test(value))) throw Error(error);
    const [whole, part = ''] = (value || '0').replace(/^0+(?=\d)/, '').split('.');
    const rate = BigInt(whole + part.padEnd(7, '0'));
    if (rate > denominator) throw Error(error);
    return {
      percent: whole + ('.' + part).replace(/0+$/, '').replace(/\.$/, ''),
      amount: (base * rate + denominator / 2n) / denominator,
    };
  }
  const reduction = adjustment(subtotal, discount, 'a discount');
  const taxable = subtotal - reduction.amount;
  const charge = adjustment(taxable, tax, 'tax');
  return {
    total: taxable + charge.amount,
    amounts: {
      discount: reduction.percent, tax: charge.percent, subtotalStroops: subtotal.toString(),
      discountStroops: reduction.amount.toString(), taxStroops: charge.amount.toString(),
    },
  };
}

const textarea = (name, label, value, esc) =>
  `<label>${label}<textarea class="invoice-text" name="${name}" maxlength="300" rows="2">${esc(value ?? '')}</textarea></label>`;
const inlineLogo = value => /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : '';

export function profileForm(profile, { esc, icon, input }) {
  const logo = inlineLogo(profile?.logo);
  return `<form class="sheet business-profile" method="post" data-form="profile">
    <div><h1>Business profile</h1>
      <p class="subtle">Anyone with a checkout link can see the business details on that invoice.</p></div>
    <div class="logo-editor">
      <div class="logo-frame">
        <img class="business-logo" alt="Business logo preview" ${logo ? `src="${esc(logo)}"` : 'hidden'}>
        ${icon('paper')}
      </div>
      <div>
        <div class="actions">
          <label class="btn secondary small logo-upload">Choose logo
            <input type="file" accept="image/png,image/jpeg" aria-describedby="logo-info">
          </label>
          <button class="btn ghost small" type="button" data-clear-logo ${logo ? '' : 'hidden'}>Remove</button>
        </div>
        <p id="logo-info" class="subtle" role="status">PNG or JPEG, up to 5 MB.</p>
      </div>
    </div>
    <div class="columns">
      ${input('name', 'Business display name', 'maxlength="80" required autocomplete="organization"', profile?.name)}
      ${input('email', 'Public contact email', 'type="email" maxlength="160" autocomplete="off"', profile?.email)}
    </div>
    ${textarea('address', 'Business address', profile?.address, esc)}
    ${input('country', 'Country', 'maxlength="80" autocomplete="country-name"', profile?.country)}
    <div class="rule"><h2>Invoice defaults</h2>
      <p class="subtle">New invoices use these settings. Issued invoices won’t change.</p></div>
    <div class="columns">
      ${input('prefix', 'Invoice prefix', 'maxlength="10" pattern="[A-Za-z0-9]{1,10}" placeholder="INV" title="Up to 10 letters or digits"', profile?.prefix || 'INV')}
      <label>Default testnet asset
        <select name="preferredAsset"><option>XLM</option><option ${profile?.preferredAsset === 'USDC' ? 'selected' : ''}>USDC</option></select>
      </label>
    </div>
    <p class="subtle prefix-hint">Use up to 10 letters or digits for the prefix. For example, INV becomes INV-0001.</p>
    ${textarea('terms', 'Default payment terms', profile?.terms, esc)}
    <div class="actions"><button class="btn primary" type="submit">Save profile${icon('check')}</button></div>
  </form>`;
}

async function resizeLogo(file) {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 5000000) {
    throw Error('Choose a PNG or JPEG up to 5 MB.');
  }
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const signature = file.type === 'image/png' ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  if (!signature.every((byte, i) => header[i] === byte)) throw Error('Choose a valid PNG or JPEG.');
  const bitmap = await createImageBitmap(file).catch(() => { throw Error('Could not read this logo. Try a different image.'); });
  try {
    const canvas = document.createElement('canvas');
    const longest = Math.max(bitmap.width, bitmap.height);
    for (let edge = Math.min(longest, logoEdge); edge >= 1; edge = Math.floor(edge * 0.75)) {
      canvas.width = Math.max(1, Math.round(bitmap.width * edge / longest));
      canvas.height = Math.max(1, Math.round(bitmap.height * edge / longest));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const logo = canvas.toDataURL(file.type, 0.88);
      if (logo.length <= logoLimit && inlineLogo(logo)) return logo;
    }
    throw Error('Try a smaller logo.');
  } finally {
    bitmap.close();
  }
}

// Preview and immediate submit share one decode. A late result must not
// overwrite a different selection or a removal.
const resized = new WeakMap();
function selectedLogo(form) {
  const file = form.querySelector('[type=file]').files[0];
  if (!file) return form.querySelector('.business-logo').getAttribute('src') || '';
  if (!resized.has(file)) resized.set(file, resizeLogo(file));
  return resized.get(file);
}

export function bindProfile(form) {
  if (!form) return;
  const picker = form.querySelector('[type=file]');
  const preview = form.querySelector('.business-logo');
  const remove = form.querySelector('[data-clear-logo]');
  const info = form.querySelector('#logo-info');
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    picker.setCustomValidity('');
    remove.hidden = false;
    info.textContent = 'Preparing logo…';
    try {
      const logo = await selectedLogo(form);
      if (picker.files[0] !== file) return;
      preview.src = logo;
      preview.hidden = false;
      info.textContent = 'Logo ready. Save your profile to keep it.';
    } catch (error) {
      if (picker.files[0] !== file) return;
      picker.setCustomValidity(error.message);
      info.textContent = error.message;
    }
  };
  remove.onclick = () => {
    picker.value = '';
    picker.setCustomValidity('');
    preview.removeAttribute('src');
    preview.hidden = remove.hidden = true;
    info.textContent = 'PNG or JPEG, up to 5 MB.';
    picker.focus();
  };
}

export async function readProfile(form) {
  return { ...Object.fromEntries(new FormData(form)), logo: await selectedLogo(form) };
}

export function extraFields(bill, profile, { esc, input }) {
  const extras = bill?.extras ?? {};
  const percent = 'inputmode="decimal" maxlength="11" placeholder="0"';
  const rate = value => value === '0' ? '' : value;
  const optional = extras.billingAddress || extras.terms || extras.interval || bill?.note;
  return `<div class="invoice-extras rule">
    <div class="columns">
      ${input('extraDiscount', 'Discount (%)', percent, rate(extras.discount))}
      ${input('extraTax', 'Tax (%)', percent, rate(extras.tax))}
    </div>
    <p class="subtle">Tax applies after the discount. Each amount rounds to 7 decimal places.</p>
  </div>
  <details class="draft-optional" ${optional ? 'open' : ''}><summary>Client billing, terms, note and repeat</summary>
    <div class="optional-fields">
      ${textarea('extraBilling', 'Client billing address · visible on checkout', extras.billingAddress, esc)}
      ${textarea('extraTerms', 'Payment terms', extras.terms ?? profile?.terms, esc)}
      ${input('note', 'Note for the client (optional)', 'maxlength="300" placeholder="A short thank you"', bill?.note)}
      <label>Repeat as a draft
        <select name="extraInterval">${intervals.map(value =>
          `<option value="${value}" ${extras.interval === value ? 'selected' : ''}>${value ? value[0].toUpperCase() + value.slice(1) : 'One-time invoice'}</option>`
        ).join('')}</select>
      </label>
      <p class="subtle">Choose an interval to reuse this invoice as a template. You create each draft manually. Nothing is issued or emailed automatically.</p>
    </div>
  </details>`;
}

export function readExtras(form) {
  const fields = form.elements;
  return {
    billingAddress: fields.extraBilling.value, terms: fields.extraTerms.value,
    discount: fields.extraDiscount.value.trim(), tax: fields.extraTax.value.trim(), interval: fields.extraInterval.value,
  };
}

export function draftTotals(form, subtotal) {
  const { discount, tax } = readExtras(form);
  return calculateAdjustments(subtotal, discount, tax);
}

export function brandHeader(bill, { esc, avatar }) {
  const profile = bill.profile ?? {};
  const name = profile.name || bill.merchant?.name || bill.merchantName;
  if (!name) return '';
  const logo = inlineLogo(profile.logo);
  const details = [profile.address, profile.country, profile.email].filter(Boolean).map(value => `<small>${esc(value)}</small>`).join('');
  return `<div class="business-heading">
    ${logo ? `<img class="business-logo" alt="" src="${esc(logo)}">` : avatar(name)}
    <div><strong>${esc(name)}</strong>${details}</div>
  </div>`;
}

export function invoiceNotes(bill, { esc }) {
  const { billingAddress, terms } = bill.extras ?? {};
  return {
    billing: billingAddress ? `<small class="preline">${esc(billingAddress)}</small>` : '',
    terms: terms ? `<p class="invoice-note"><small>Payment terms</small>${esc(terms)}</p>` : '',
  };
}

export function adjustments(bill, { money, esc }) {
  const extras = bill.extras;
  if (!extras?.subtotalStroops) return '';
  const { discount, tax, subtotalStroops, discountStroops, taxStroops } = extras;
  const row = (label, value, sign = '') =>
    `<div class="metric"><span>${label}</span><strong>${sign}${esc(money(value, bill.asset))}</strong></div>`;
  return row('Subtotal', subtotalStroops) +
    (discount && discount !== '0' ? row(`Discount (${esc(discount)}%)`, discountStroops, '−') : '') +
    (tax && tax !== '0' ? row(`Tax (${esc(tax)}%)`, taxStroops) : '');
}
