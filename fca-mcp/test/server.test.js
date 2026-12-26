import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { fakeFetch, registerRoutes } from './helpers.js';

async function connect(config) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([createServer(config).connect(a), client.connect(b)]);
  return client;
}
const body = (r) => JSON.parse(r.content[0].text);

test('offers four tools, all marked read-only', async () => {
  const { tools } = await (await connect({ fetch: fakeFetch({}).fetch })).listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['check_firm', 'find_firm', 'find_rule', 'money_guidance']);
  for (const t of tools) assert.equal(t.annotations.readOnlyHint, true);
});

test('check_firm works through the protocol', async () => {
  const c = await connect({ email: 'a@example.test', key: 'k', fetch: fakeFetch(registerRoutes()).fetch });
  const r = await c.callTool({ name: 'check_firm', arguments: { frn: '999001', phone: '07700 900123' } });
  assert.equal(body(r).comparison.phone, 'different');
  assert.match(body(r).limits, /does not show that a payment is safe/);
});

test('a missing key comes back as a readable tool error', async () => {
  const c = await connect({ fetch: fakeFetch({}).fetch });
  const r = await c.callTool({ name: 'find_firm', arguments: { name: 'Fernway' } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /FCA_REGISTER_EMAIL/);
});

test('starts as a real program and answers', async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../src/index.js', import.meta.url))], env: {} });
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(transport);
  const r = await client.callTool({ name: 'find_rule', arguments: { reference: 'PRIN 2A.2' } });
  assert.match(body(r).url, /prin2as2/);
  await client.close();
});
