export const endpoint = 'https://soroban-testnet.stellar.org';

export async function rpc(method, params = {}) {
  if (!['getNetwork', 'getHealth', 'getLedgers', 'getLedgerEntries', 'getEvents', 'getTransaction'].includes(method)) {
    throw new Error('Read-only Stellar RPC');
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  const { result, error } = await response.json();
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
}
