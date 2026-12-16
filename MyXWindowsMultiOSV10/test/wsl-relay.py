"""Connects X programs in WSL with a server on Windows over loopback only, without a firewall rule.

  in WSL:      python3 wsl-relay.py wsl 21        programs use DISPLAY=127.0.0.1:21
  on Windows:  python  wsl-relay.py win 21 20     the server is display 20

Windows keeps a few connections to WSL waiting; every X program gets one of them.
"""
import queue
import socket
import sys
import threading


def pump(a, b):
    try:
        while data := a.recv(1 << 16):
            b.sendall(data)
    except OSError:
        pass
    for s in (a, b):
        try:
            s.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


def join(a, b):
    for s in (a, b):
        s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    threading.Thread(target=pump, args=(a, b), daemon=True).start()
    pump(b, a)


def listen(port):
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("127.0.0.1", port))
    s.listen(64)
    return s


def wsl(display):
    idle = queue.Queue()
    tunnels, programs = listen(7000 + display), listen(6000 + display)

    def collect():
        while True:
            idle.put(tunnels.accept()[0])

    threading.Thread(target=collect, daemon=True).start()
    print("ready", flush=True)
    while True:
        c = programs.accept()[0]
        threading.Thread(target=lambda c=c: join(c, idle.get()), daemon=True).start()


def win(display, server):
    def tunnel():
        while True:
            t = socket.create_connection(("127.0.0.1", 7000 + display))
            first = t.recv(1 << 16)
            threading.Thread(target=tunnel, daemon=True).start()
            if first:
                x = socket.create_connection(("127.0.0.1", 6000 + server))
                x.sendall(first)
                join(t, x)
            return

    for _ in range(6):
        threading.Thread(target=tunnel, daemon=True).start()
    print("ready", flush=True)
    threading.Event().wait()


if sys.argv[1] == "wsl":
    wsl(int(sys.argv[2]))
else:
    win(int(sys.argv[2]), int(sys.argv[3]))
