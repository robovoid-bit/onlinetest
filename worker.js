import { DurableObject } from "cloudflare:workers";
const LOBBIES = ["Lobby-1", "Lobby-2", "Lobby-3", "Lobby-4"], MAX = 8;

export class Room extends DurableObject {
  count() { return this.ctx.getWebSockets().length; }
  fetch() {
    if (this.count() >= MAX) return new Response("Full", { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(crypto.randomUUID().slice(0, 8));
    return new Response(null, { status: 101, webSocket: client });
  }
  send(from, data) {
    for (const ws of this.ctx.getWebSockets())
      if (ws !== from) try { ws.send(JSON.stringify(data)); } catch {}
  }
  webSocketMessage(ws, msg) {
    if (typeof msg !== "string" || msg.length > 1000) return;
    try { this.send(ws, { ...JSON.parse(msg), id: ws.deserializeAttachment(), gone: false }); } catch {}
  }
  webSocketClose(ws) { this.send(ws, { id: ws.deserializeAttachment(), gone: true }); try { ws.close(); } catch {} }
  webSocketError(ws) { this.webSocketClose(ws); }
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    const room = (name) => env.ROOMS.get(env.ROOMS.idFromName(name));
    if (path === "/api/lobbies") {
      const n = await Promise.all(LOBBIES.map((l) => room(l).count()));
      return Response.json(Object.fromEntries(LOBBIES.map((l, i) => [l, n[i]])));
    }
    const m = path.match(/^\/api\/room\/([\w%-]{1,40})$/);
    if (m && req.headers.get("Upgrade") === "websocket") return room(m[1]).fetch(req);
    return env.ASSETS.fetch(req);
  },
};
