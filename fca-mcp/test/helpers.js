// Stand-in for the network. `routes` maps a URL's path + query to a reply.
export function fakeFetch(routes) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    const u = new URL(url);
    calls.push({ url: String(url), host: u.host, headers: options.headers ?? {}, options });
    const reply = routes[u.pathname + u.search];
    if (reply instanceof Error) throw reply;
    if (!reply) return new Response('not found', { status: 404 });
    const { httpStatus = 200, ...body } = reply;
    return new Response(JSON.stringify(body), { status: httpStatus });
  };
  return { fetch, calls };
}

const base = '/services/V0.1';
export const ok = (code, Data, ResultInfo) => ({ Status: `FSR-API-${code}-00`, Message: 'Ok', Data, ResultInfo });
export const none = (code) => ({ Status: `FSR-API-${code}-11`, Message: 'Not found', Data: null });

// A made-up firm, in the shape the Register API returns.
export function registerRoutes(over = {}) {
  return {
    [`${base}/Search?q=Fernway&type=firm`]: ok('04-01', [
      { Name: 'Fernway Insurance Limited (Postcode: ZZ1 1ZZ)', 'Reference Number': '999001', Status: 'Authorised', 'Type of business or Individual': 'Firm', URL: 'x' },
    ], { page: '1', per_page: '20', total_count: '1' }),
    [`${base}/Firm/999001`]: ok('02-01', [
      { 'Organisation Name': 'Fernway Insurance Limited', FRN: '999001', Status: 'Authorised', 'Status Effective Date': 'Mon Jan 01 00:00:00 GMT 2018', 'Business Type': 'Regulated', 'Exceptional Info Details': [] },
    ]),
    [`${base}/Firm/999001/Names`]: ok('02-04', [
      { 'Current Names': [{ Name: 'Fernway Direct', Status: 'Trading' }] },
      { 'Previous Names': [{ Name: 'Old Fern Cover', Status: 'Trading' }] },
    ]),
    [`${base}/Firm/999001/Address`]: ok('02-02', [
      { 'Address Type': 'Principal Place of Business', 'Phone Number': '+44 2079460000', 'Website Address': 'www.fernway.example', 'Address Line 1': '1 Test Street', Town: 'Testford', Postcode: 'ZZ1 1ZZ' },
    ]),
    [`${base}/Firm/999001/Permissions`]: ok('02-03', { 'Effecting contracts of insurance': [{ 'Customer Type': ['Retail (Non-Investment Insurance)'] }] }),
    ...over,
  };
}
