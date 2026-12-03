// Finds a TCP port nobody uses: nothing answers on 127.0.0.1 or ::1, and both can be bound exclusively.
import net from "node:net";

function answers(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(300, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

function bindable(host, port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", (e) => resolve(e.code === "EADDRNOTAVAIL" || e.code === "EAFNOSUPPORT"));
    server.listen({ host, port, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

export async function freePort(start) {
  for (let port = start; port < start + 200; port += 1) {
    if ((await answers("127.0.0.1", port)) || (await answers("::1", port))) continue;
    if ((await bindable("127.0.0.1", port)) && (await bindable("::1", port)) && (await bindable("0.0.0.0", port))) return port;
  }
  throw new Error(`no free port from ${start}`);
}
