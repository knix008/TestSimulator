// Ports: is something listening (net.connect → 'connect' or 'error'), and a free one
// (net.createServer().listen(0) → address().port), asked of xtask.
import { host } from '../host.js';
import { EventEmitter } from './events.js';

class Socket extends EventEmitter {
  destroy() {
    this.destroyed = true;
  }

  end() {
    this.destroyed = true;
  }
}

export function connect(port, hostName = '127.0.0.1') {
  const socket = new Socket();
  const options = typeof port === 'object' ? port : { port, host: hostName };
  host('port', { op: 'open', port: Number(options.port), host: options.host ?? '127.0.0.1' }).then(
    (answer) => (answer.value ? socket.emit('connect') : socket.emit('error', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))),
    (error) => socket.emit('error', error),
  );
  return socket;
}

export const createConnection = connect;

class Server extends EventEmitter {
  listen(port, ...rest) {
    const callback = rest.find((item) => typeof item === 'function');
    const pick = port ? Promise.resolve({ value: port }) : host('port', { op: 'free' });
    pick.then((answer) => {
      this.port = answer.value;
      this.emit('listening');
      callback?.();
    });
    return this;
  }

  address() {
    return { port: this.port, address: '127.0.0.1', family: 'IPv4' };
  }

  close(callback) {
    setTimeout(() => callback?.());
    return this;
  }
}

export const createServer = () => new Server();

export default { connect, createConnection, createServer };
