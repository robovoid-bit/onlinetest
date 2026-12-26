import { DurableObject } from "cloudflare:workers";
const W = 1600, H = 1000;
const spot = () => ({ x: 80 + Math.random() * (W - 160), y: 80 + Math.random() * (H - 160) });

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/ws" || request.headers.get("Upgrade") !== "websocket") return new Response("Not found", { status: 404 });
    const room = (url.searchParams.get("room") || "lobby").slice(0, 24);
    return env.ROOM.get(env.ROOM.idFromName(room)).fetch(request);
  }
};

// One Room object holds everyone in the same room.
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  async star() {
    let s = await this.ctx.storage.get("star");
    if (!s) await this.ctx.storage.put("star", (s = spot()));
    return s;
  }
  async fetch() {
    if (this.ctx.getWebSockets().length >= 32) return new Response("Room full", { status: 503 });
    const star = await this.star();
    const [client, server] = Object.values(new WebSocketPair());
    const me = { id: crypto.randomUUID().slice(0, 8), ...spot(), hue: Math.floor(Math.random() * 360), score: 0 };
    const players = this.ctx.getWebSockets().map(s => s.deserializeAttachment());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(me);
    server.send(JSON.stringify({ t: "welcome", me, players, star }));
    this.broadcast({ t: "player", p: me }, server);
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(ws, message) {
    let m;
    try { m = JSON.parse(message); } catch { return; }
    if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) return;
    const star = await this.star();
    const me = ws.deserializeAttachment();
    me.x = Math.max(0, Math.min(W, m.x));
    me.y = Math.max(0, Math.min(H, m.y));
    const got = Math.hypot(me.x - star.x, me.y - star.y) < 45;
    if (got) me.score++;
    ws.serializeAttachment(me);
    this.broadcast({ t: "player", p: me }, got ? null : ws);
    if (got) {
      const next = spot();
      await this.ctx.storage.put("star", next);
      this.broadcast({ t: "star", star: next });
    }
  }
  webSocketClose(ws) { this.leave(ws); }
  webSocketError(ws) { this.leave(ws); }
  leave(ws) {
    this.broadcast({ t: "left", id: ws.deserializeAttachment().id }, ws);
    try { ws.close(1000); } catch {}
  }
  broadcast(data, except) {
    const text = JSON.stringify(data);
    for (const s of this.ctx.getWebSockets()) {
      if (s !== except) try { s.send(text); } catch {}
    }
  }
}
