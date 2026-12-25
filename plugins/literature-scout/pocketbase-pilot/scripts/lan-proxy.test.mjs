import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { createLanProxy } from "./lan-proxy.mjs";

test("only explicit private listeners and loopback upstreams are accepted", () => {
  for (const listen of [
    "http://0.0.0.0:8091",
    "http://8.8.8.8:8091",
    "http://192.168.0.10",
    "http://192.168.0.10:8091/path",
  ])
    assert.throws(() => createLanProxy(listen, "http://127.0.0.1:8091"));
  assert.throws(() => createLanProxy("http://192.168.0.10:8091", "http://172.16.0.10:8091"));
  createLanProxy("http://192.168.0.10:8091", "http://127.0.0.1:8091").server.close();
});

test("streams request bodies, preserves authentication and cookies, and retains denied status", async (t) => {
  const upstream = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.writeHead(req.url === "/denied" ? 403 : 200, { "Set-Cookie": ["a=b; HttpOnly", "c=d; SameSite=Strict"] });
    res.write(
      JSON.stringify({
        body,
        auth: req.headers.authorization,
        path: req.url,
        host: req.headers.host,
        forwarded: req.headers["x-forwarded-for"],
      }),
    );
    res.end();
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const { server } = createLanProxy("http://127.0.0.1:18091", `http://127.0.0.1:${upstream.address().port}`);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => server.close(resolve)),
      new Promise((resolve) => upstream.close(resolve)),
    ]);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + "/api/test?q=1", {
    method: "POST",
    body: "fixture",
    headers: { Authorization: "Bearer synthetic", "X-Forwarded-For": "spoofed" },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.getSetCookie().length, 2);
  assert.deepEqual(await response.json(), {
    body: "fixture",
    auth: "Bearer synthetic",
    path: "/api/test?q=1",
    host: `127.0.0.1:${upstream.address().port}`,
    forwarded: "127.0.0.1",
  });
  const denied = await fetch(base + "/denied");
  assert.equal(denied.status, 403);
  await denied.text();
});

test("realtime SSE delivers events before the upstream response ends", async (t) => {
  let realtime;
  const upstream = http.createServer((req, res) => {
    realtime = res;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("data: first\n\n");
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const { server } = createLanProxy("http://127.0.0.1:18091", `http://127.0.0.1:${upstream.address().port}`);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => server.close(resolve)),
      new Promise((resolve) => upstream.close(resolve)),
    ]);
  });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/realtime`);
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), "data: first\n\n");
  assert.equal(realtime.writableEnded, false);
  realtime.end("data: second\n\n");
  assert.equal(new TextDecoder().decode((await reader.read()).value), "data: second\n\n");
  assert.equal((await reader.read()).done, true);
});
