// A stand-in for the web services the app speaks to, on this computer only. It remembers what it was asked.
import http from 'node:http';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*' };

/** `files`: { '/path': { type, body, headers } }. Answers { url, calls, close }. */
export async function mockServices(files = {}, routes = {}) {
  const calls = [];
  const server = http.createServer((request, response) => {
    const parts = [];
    request.on('data', (chunk) => parts.push(chunk));
    request.on('end', async () => {
      const url = new URL(request.url, 'http://mock');
      const body = Buffer.concat(parts);
      if (request.method === 'OPTIONS') { response.writeHead(204, CORS).end(); return; }
      const call = { method: request.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: request.headers, body };
      calls.push(call);
      const route = Object.entries(routes).find(([key]) => `${call.method} ${call.path}`.startsWith(key))?.[1];
      const answer = route ? await route(call, calls) : files[call.path] ?? { status: 404, body: 'nothing here' };
      const content = typeof answer.body === 'object' && !Buffer.isBuffer(answer.body) && answer.body !== null ? JSON.stringify(answer.body) : answer.body ?? '';
      response.writeHead(answer.status ?? 200, { ...CORS, 'Content-Type': answer.type ?? 'application/json', ...(answer.headers ?? {}) }).end(content);
    });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, calls, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }) };
}
