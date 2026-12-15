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
