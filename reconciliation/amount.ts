export const maxStroops = 9223372036854775807n;

export function parseAmount(value: unknown) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,11})(\.[0-9]{1,7})?$/.test(value)) {
    throw Error('Enter a positive amount with up to 7 decimal places.');
  }
  const [whole, part = ''] = value.split('.');
  const amount = BigInt(whole) * 10000000n + BigInt(part.padEnd(7, '0'));
  if (amount <= 0n || amount > maxStroops) throw Error('Amount outside the test XLM range.');
  return amount;
}
