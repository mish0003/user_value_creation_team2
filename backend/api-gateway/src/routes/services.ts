import { createProxyMiddleware, fixRequestBody } from 'http-proxy-middleware';
import type { RequestHandler } from 'express';
import type { ServerResponse } from 'http';

// One entry per partner service: requests to /<prefix>/... go to that service with the prefix removed,
// e.g. GET /warehouse/cars -> GET http://warehouse:3002/cars
export const SERVICES = [
  { prefix: '/webshop', env: 'WEBSHOP_URL', fallback: 'http://localhost:3001' },
  { prefix: '/warehouse', env: 'WAREHOUSE_URL', fallback: 'http://localhost:3002' },
  { prefix: '/hongkong', env: 'HONGKONG_URL', fallback: 'http://localhost:3003' },
  { prefix: '/printing', env: 'PRINTING_URL', fallback: 'http://localhost:3004' },
  { prefix: '/dhl', env: 'DHL_URL', fallback: 'http://localhost:3005' },
  { prefix: '/controltower', env: 'CONTROLTOWER_URL', fallback: 'http://localhost:3006' },
].map((s) => ({ ...s, target: process.env[s.env] || s.fallback }));

export const serviceProxies: RequestHandler[] = SERVICES.map(({ prefix, target }) =>
  createProxyMiddleware({
    target,
    changeOrigin: true,
    pathFilter: (path) => path === prefix || path.startsWith(`${prefix}/`),
    pathRewrite: (path) => path.slice(prefix.length) || '/',
    on: {
      // express.json() in server.ts drains the request stream; re-send the parsed body.
      proxyReq: fixRequestBody,
      error: (_err, _req, res) => {
        const response = res as ServerResponse;
        response.writeHead(502, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: `${prefix.slice(1)} service is unavailable` }));
      },
    },
  }) as RequestHandler,
);
