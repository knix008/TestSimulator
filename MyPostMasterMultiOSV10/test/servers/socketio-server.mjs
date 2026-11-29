// Socket.IO 4 test server; allowEIO3 makes it accept Socket.IO 2.x clients (Engine.IO 3) too.
//   "/"       echo (same args back as "echo"), any event with an ack callback is acked with its args,
//             "binary" → "binary" with the Buffer(s) back, "ask" → the server emits "question" with an ack and
//             emits "answer" with the client's ack args, "join" → joins a room and broadcasts, "bye" → disconnects.
//   "/admin"  needs auth { token: "secret" } (v3+) or query token=secret (v2); emits "welcome".
// On connect every socket gets "welcome" { id, nsp, eio, auth, query }.
import http from 'node:http';
import { Server } from 'socket.io';

export async function startSocketIoServer({ host = '127.0.0.1' } = {}) {
  const httpServer = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  const sockets = new Set();
  httpServer.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  const io = new Server(httpServer, { allowEIO3: true, cors: { origin: '*' }, pingInterval: 2000, pingTimeout: 4000, maxHttpBufferSize: 5e6 });

  const setup = (nsp) => (socket) => {
    socket.emit('welcome', { id: socket.id, nsp: nsp.name, eio: socket.conn.protocol, auth: socket.handshake.auth, query: socket.handshake.query });
    socket.onAny((event, ...args) => {
      const ack = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      if (event === 'ask') {
        socket.timeout(5000).emit('question', ...args, (err, ...reply) => { socket.emit('answer', err ? { error: err.message } : reply); });
      } else if (event === 'binary') {
        socket.emit('binary', ...args);
      } else if (event === 'join') {
        socket.join(String(args[0]));
        nsp.to(String(args[0])).emit('joined', { room: args[0], id: socket.id });
      } else if (event === 'bye') {
        setTimeout(() => socket.disconnect(true), 10);
      } else if (!ack) {
        socket.emit(event === 'echo' ? 'echo' : event, ...args);
      }
      if (ack) ack(...args);
    });
  };
  io.on('connection', setup(io.of('/')));
  const admin = io.of('/admin');
  admin.use((socket, next) => {
    const token = socket.handshake.auth?.token ?? socket.handshake.query?.token;
    if (token === 'secret') next();
    else next(Object.assign(new Error('not authorized'), { data: { hint: 'auth { token: "secret" }' } }));
  });
  admin.on('connection', setup(admin));

  await new Promise((r) => httpServer.listen(0, host, r));
  const port = httpServer.address().port;
  return {
    port, url: `http://${host}:${port}`, io,
    async close() {
      io.disconnectSockets(true);
      for (const s of sockets) s.destroy();
      await new Promise((r) => io.close(() => r()));
      await new Promise((r) => { if (httpServer.listening) httpServer.close(() => r()); else r(); });
    },
  };
}
