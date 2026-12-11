// A LAN-only HTTP entrypoint for the existing loopback PocketBase service.
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

function endpoint(value, upstream) {
  const url = new URL(value);
  const octets = url.hostname.split(".").map(Number);
  const privateIPv4 =
    net.isIP(url.hostname) === 4 &&
    (octets[0] === 10 ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168) ||
      octets[0] === 127);
  if (
    url.protocol !== "http:" ||
    !url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    !privateIPv4 ||
    (upstream && url.hostname !== "127.0.0.1")
  )
    throw new Error("explicit_private_endpoint_required");
  return url;
}

function headersWithoutHopHeaders(headers) {
  const result = { ...headers };
  const connectionHeaders = String(headers.connection || "")
    .split(",")
    .map((v) => v.trim().toLowerCase());
  for (const name of [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    ...connectionHeaders,
  ])
    delete result[name];
  return result;
}

export function createLanProxy(listenUrl, upstreamUrl) {
  const listen = endpoint(listenUrl, false),
    upstream = endpoint(upstreamUrl, true);
  const server = http.createServer((req, res) => {
    // Do not accept absolute proxy URLs or forward to a client-selected host.
    if (!req.url.startsWith("/") || req.url.startsWith("//")) {
      res.writeHead(400);
      res.end();
      return;
    }
    const headers = headersWithoutHopHeaders(req.headers);
    headers.host = upstream.host;
    headers["x-forwarded-for"] = req.socket.remoteAddress;
    headers["x-forwarded-host"] = listen.host;
    headers["x-forwarded-proto"] = "http";
    const request = http.request(
      { hostname: upstream.hostname, port: upstream.port, method: req.method, path: req.url, headers },
      (response) => {
        res.writeHead(response.statusCode, headersWithoutHopHeaders(response.headers));
        response.on("error", () => res.destroy());
        response.pipe(res);
      },
    );
    request.on("error", () => {
      if (res.headersSent) res.destroy();
      else {
        res.writeHead(502, { "Content-Type": "text/plain" });
        res.end("PocketBase unavailable\n");
      }
    });
    req.on("aborted", () => request.destroy());
    req.on("error", () => request.destroy());
    res.on("close", () => {
      if (!res.writableFinished) request.destroy();
    });
    req.pipe(request);
  });
  return { server, listen };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length !== 4) throw new Error("usage_lan-proxy_LISTEN_URL_LOOPBACK_UPSTREAM_URL");
  const { server, listen } = createLanProxy(process.argv[2], process.argv[3]);
  server.listen(Number(listen.port), listen.hostname);
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close());
}
