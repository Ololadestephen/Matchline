// Circle's Stellar testnet issuer: https://developers.circle.com/stablecoins/usdc-contract-addresses
// Contract IDs are derived from the corresponding SDK Asset on Networks.TESTNET.
const issuer = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const assets = Object.freeze({
  XLM: Object.freeze({
    contract: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
    topic: 'native', issuer: '',
  }),
  USDC: Object.freeze({
    contract: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
    topic: `USDC:${issuer}`, issuer,
  }),
});
