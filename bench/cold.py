# Time from process start to the first 200 answer on GET /, best of 5.
import subprocess, time, socket, sys, os
def first_ok(port, t0):
    while True:
        try:
            s = socket.create_connection(("127.0.0.1", port), timeout=1)
            s.sendall(b"GET / HTTP/1.1\r\nHost: x\r\nUser-Agent: t\r\nConnection: close\r\n\r\n")
            if s.recv(64).startswith(b"HTTP/1.1 200"):
                s.close(); return time.perf_counter() - t0
            s.close()
        except OSError:
            time.sleep(0.0005)
cases = {
  "bono native": (["../bono-demo"], 3100, "."),
  "hono on bun": (["bun", "app.ts"], 3101, "hono"),
  "bono wasm in bun shim": (["bun", "serve.mjs"], 3102, "../wasm"),
}
for name, (cmd, port, cwd) in cases.items():
    best = 9e9
    for _ in range(5):
        env = dict(os.environ, PORT=str(port), NODE_ENV="production")
        t0 = time.perf_counter()
        p = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        best = min(best, first_ok(port, t0)); p.kill(); p.wait(); time.sleep(0.2)
    print(f"{name}: {best*1000:.1f} ms")
