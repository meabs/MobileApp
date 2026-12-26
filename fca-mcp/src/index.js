#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

const server = createServer({ email: process.env.FCA_REGISTER_EMAIL, key: process.env.FCA_REGISTER_KEY });
await server.connect(new StdioServerTransport());
