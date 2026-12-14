import { writeFileSync } from 'node:fs';
import { Networks } from '@stellar/stellar-sdk';
import { invoice, sac, validatePair } from './invoices.mjs';

const [receiver, payer, ledger, file] = process.argv.slice(2);
const pair = {
  network: Networks.TESTNET,
  assetContract: sac,
  receiver,
  payer,
  afterLedger: Number(ledger),
  A: invoice(receiver),
  B: invoice(receiver),
};
validatePair(pair);
const data = `${JSON.stringify(pair, null, 2)}\n`;
writeFileSync(file, data, { flag: 'wx' });
console.log('Testnet only. Test XLM sent here cannot be withdrawn.');
console.log(data);
