// gRPC test server: mypm.echo.Echo (echo.proto) with server reflection (v1 and v1alpha), h2c on 127.0.0.1.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { ReflectionService } from '@grpc/reflection';

export const ECHO_PROTO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'echo.proto');

function metadataObject(md) {
  const out = {};
  for (const [k, v] of Object.entries(md.getMap())) out[k] = Buffer.isBuffer(v) ? v.toString('base64') : String(v);
  return out;
}
const now = () => { const ms = Date.now(); return { seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1e6 }; };

export async function startGrpcServer({ host = '127.0.0.1' } = {}) {
  const def = protoLoader.loadSync(ECHO_PROTO, { keepCase: true, longs: String, enums: String, defaults: true, oneofs: true });
  const pkg = grpc.loadPackageDefinition(def);
  const server = new grpc.Server();
  server.addService(pkg.mypm.echo.Echo.service, {
    Unary(call, cb) {
      const req = call.request;
      if (req.message === 'invalid') { cb({ code: grpc.status.INVALID_ARGUMENT, details: 'message must not be "invalid"' }); return; }
      const md = new grpc.Metadata(); md.set('x-echo', 'unary');
      call.sendMetadata(md);
      cb(null, { echo: req, index: 0, received_at: now(), metadata: metadataObject(call.metadata) });
    },
    ServerStream(call) {
      const { message, count = 3, interval_ms: interval = 0 } = call.request;
      let i = 0;
      const tick = () => {
        if (call.cancelled) return;
        if (i >= count) { call.end(); return; }
        call.write({ echo: { message: `${message} #${i}` }, index: i, received_at: now() });
        i++;
        if (interval) setTimeout(tick, interval); else setImmediate(tick);
      };
      tick();
    },
    ClientStream(call, cb) {
      const messages = []; let total = 0n;
      call.on('data', (r) => { messages.push(r.message); total += BigInt(r.big || 0); });
      call.on('end', () => cb(null, { count: messages.length, messages, total_big: total.toString() }));
      call.on('error', () => {});
    },
    Bidi(call) {
      let i = 0;
      call.on('data', (r) => call.write({ echo: r, index: i++, received_at: now() }));
      call.on('end', () => call.end());
      call.on('error', () => {});
    },
    Fail(call, cb) {
      const md = new grpc.Metadata(); md.set('x-fail', 'yes');
      cb({ code: call.request.code || grpc.status.INTERNAL, details: call.request.message || 'failed on purpose', metadata: md });
    },
  });
  new ReflectionService(def).addToServer(server);
  const port = await new Promise((resolve, reject) => server.bindAsync(`${host}:0`, grpc.ServerCredentials.createInsecure(), (err, p) => (err ? reject(err) : resolve(p))));
  return {
    port, address: `${host}:${port}`, url: `http://${host}:${port}`,
    close: () => new Promise((resolve) => { server.tryShutdown(() => resolve()); setTimeout(() => { server.forceShutdown(); resolve(); }, 1000).unref(); }),
  };
}
