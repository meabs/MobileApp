/** Stands in for TrueLayer's sandbox, with the shapes shown in its documentation. */
export const BANK = { TRUELAYER_CLIENT_ID: 'sandbox-cancara-1', TRUELAYER_CLIENT_SECRET: 'bank-secret', BANK_SEAL: 'bank-seal' };

export function fakeBank({ accounts = 2, payments = 120 } = {}) {
  const bank = { refresh: 'refresh-1', n: 1, deleted: false, fail: null };
  const list = Array.from({ length: accounts }, (_, i) => ({
    update_timestamp: '2026-12-26T00:00:00Z', account_id: `acc/${i}`, account_type: i % 2 ? 'SAVINGS' : 'TRANSACTION', display_name: i ? 'Rainy day 12345678' : 'Everyday', currency: 'GBP',
    account_number: { iban: 'GB35MOCK99999912345678', number: '12345678', sort_code: '99-99-99', swift_bic: 'MOCKGB00' }, provider: { display_name: 'MOCK', provider_id: 'mock', logo_uri: 'https://example.com/l.svg' },
  }));
  const pay = (i) => ({
    timestamp: new Date(Date.UTC(2026, 11, 20) - ((i * 37) % payments) * 3_600_000).toISOString(), description: `CARD PAYMENT TO SHOP ${i} 99-99-99 12345678`, transaction_type: i % 5 ? 'DEBIT' : 'CREDIT', transaction_category: 'BILL_PAYMENT',
    transaction_classification: i % 3 ? ['Shopping', 'General'] : [], amount: i % 5 ? -10.5 - i : 20 + i, currency: 'GBP', transaction_id: `t${i}`, provider_transaction_id: `p${i}`, normalised_provider_transaction_id: `txn-${i}`,
    running_balance: { currency: 'GBP', amount: 1238.6 }, meta: { bank_transaction_id: `b${i}`, provider_category: 'DEB', counter_party_preferred_name: 'A Person' }, ...(i % 2 && { merchant_name: `Shop ${i}` }),
  });
  const history = JSON.stringify({ results: Array.from({ length: payments }, (_, i) => pay(i)), status: 'Succeeded' });
  const no = (status, error) => Response.json({ error, error_description: 'secret detail' }, { status });
  bank.outside = ({ url, method, headers, body }) => {
    const { pathname, hostname } = new URL(url);
    if (bank.fail?.[0].test(pathname)) return no(...bank.fail.slice(1));
    if (hostname === 'auth.truelayer-sandbox.com' && pathname === '/connect/token') {
      if (body.client_secret !== BANK.TRUELAYER_CLIENT_SECRET) return no(400, 'invalid_client');
      if (body.grant_type === 'authorization_code' ? body.code !== 'good-code' : body.refresh_token !== bank.refresh || bank.deleted) return no(400, 'invalid_grant');
      if (body.grant_type === 'refresh_token') bank.refresh = `refresh-${bank.n += 1}`; // the strictest case: each works once
      return Response.json({ access_token: 'access', expires_in: 3600, token_type: 'Bearer', refresh_token: bank.refresh, scope: 'accounts balance transactions offline_access' });
    }
    if (headers.authorization !== 'Bearer access') return no(401, 'invalid_token');
    if (hostname === 'auth.truelayer-sandbox.com' && method === 'DELETE' && pathname === '/api/delete') { bank.deleted = true; return new Response(null, { status: 200 }); }
    if (hostname !== 'api.truelayer-sandbox.com') return new Response('unexpected', { status: 599 });
    if (pathname === '/data/v1/accounts') return Response.json({ results: list, status: 'Succeeded' });
    if (/^\/data\/v1\/accounts\/acc%2F\d+\/balance$/.test(pathname)) return Response.json({ results: [{ currency: 'GBP', available: 2150.8, current: 1161.2, overdraft: 1000 }] });
    if (/^\/data\/v1\/accounts\/acc%2F\d+\/transactions$/.test(pathname)) return new Response(history, { headers: { 'content-type': 'application/json' } });
    return no(404, 'account_not_found');
  };
  return bank;
}
