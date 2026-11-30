// Local test servers for MyPostMaster (all on free 127.0.0.1 ports).
//
//   node test/servers/run.mjs        (npm run test:servers) — starts everything, prints ONE JSON line with the URLs,
//                                    keeps running until killed (Ctrl+C / SIGTERM)
//   import { startServers, stopServers } from './test/servers/run.mjs'   — in-process for tests
//
// JSON: { http, ws, socketio, socketioV2, mqtt, mqttWs, grpc, grpcWeb, graphql, oauth2: { authorize, token, userinfo, clientId, clientSecret } }
//   socketio and socketioV2 are the same Socket.IO 4 server (allowEIO3: Socket.IO 2.x clients are accepted).
import { pathToFileURL } from 'node:url';
import { startGrpcServer } from './grpc-server.mjs';
import { startHttpServer } from './http-server.mjs';
import { startMqttBroker } from './mqtt-broker.mjs';
import { startSocketIoServer } from './socketio-server.mjs';

let running = null;

/**
 * @param {{ only?: ('http'|'socketio'|'mqtt'|'grpc')[] }} [opts]
 * @returns {Promise<{ urls: object, servers: object }>}
 */
export async function startServers({ only } = {}) {
  if (running) return running;
  const want = (name) => !only || only.includes(name);
  const servers = {};
  try {
    if (want('grpc') || want('http')) servers.grpc = await startGrpcServer();
    if (want('http')) servers.http = await startHttpServer({ grpcAddress: servers.grpc?.address });
    if (want('socketio')) servers.socketio = await startSocketIoServer();
    if (want('mqtt')) servers.mqtt = await startMqttBroker();
  } catch (err) {
    await Promise.all(Object.values(servers).map((s) => s.close().catch(() => {})));
    throw err;
  }
  const urls = {};
  if (servers.http) {
    Object.assign(urls, { http: servers.http.url, ws: servers.http.wsUrl, graphql: servers.http.graphqlUrl, grpcWeb: servers.http.url });
    urls.oauth2 = { authorize: `${servers.http.url}/oauth2/authorize`, token: `${servers.http.url}/oauth2/token`, userinfo: `${servers.http.url}/oauth2/userinfo`, clientId: 'client', clientSecret: 'secret', publicClientId: 'public', username: 'user', password: 'pass' };
  }
  if (servers.socketio) Object.assign(urls, { socketio: servers.socketio.url, socketioV2: servers.socketio.url });
  if (servers.mqtt) Object.assign(urls, { mqtt: servers.mqtt.url, mqttWs: servers.mqtt.wsUrl });
  if (servers.grpc) urls.grpc = servers.grpc.address;
  running = { urls, servers };
  return running;
}

export async function stopServers() {
  if (!running) return;
  const { servers } = running;
  running = null;
  await Promise.all(Object.values(servers).map((s) => s.close().catch(() => {})));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { urls } = await startServers();
  process.stdout.write(`${JSON.stringify(urls)}\n`);
  const stop = async () => { await stopServers(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.stdin.on?.('end', () => {});
}
