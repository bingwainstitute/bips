// BIPS live classroom engine. Zero dependencies.
// Browsers talk WebRTC directly to each other; this module only relays the "signalling" messages
// (Server-Sent Events down, POST up), keeps who-is-in-the-room, and enforces the rules:
//   - only the lecturer who created the link is the host
//   - only the host can mute / allow-unmute / remove people / end the class
//   - the link stops working 3 hours after it was created
module.exports = function createClassroom(c) {
  const { sbRest, first, json, readBody, readToken, crypto, env } = c;
  const ROOM_ID = /^[A-Za-z0-9_-]{10,40}$/;
  const rooms = new Map(); // id -> { meta, peers: Map, chat: [], timer }

  const MAX_PEERS = { video: 25, audio: 25, text: 200 };

  function ice() {
    const servers = [{ urls: "stun:stun.l.google.com:19302" }];
    if (env("TURN_URL")) servers.push({ urls: env("TURN_URL").split(",").map((s) => s.trim()), username: env("TURN_USERNAME"), credential: env("TURN_CREDENTIAL") });
    return servers;
  }
  const publicPeer = (p) => ({ id: p.pid, name: p.name, role: p.role, muted: p.muted, hostMuted: p.hostMuted, hand: p.hand });
  const write = (p, event, data) => { try { p.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) { /* closed */ } };
  const broadcast = (room, event, data, exceptPid) => { for (const p of room.peers.values()) if (p.pid !== exceptPid) write(p, event, data); };

  function end(id, message, markDb) {
    const room = rooms.get(id);
    if (!room) return;
    rooms.delete(id);
    clearTimeout(room.timer);
    for (const p of room.peers.values()) { write(p, "ended", { message }); clearInterval(p.ka); try { p.res.end(); } catch (e) { /* closed */ } }
    room.peers.clear();
    if (markDb) sbRest(`class_rooms?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ ended_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } }).catch(() => {});
  }

  // returns { room } or { status, error }
  async function load(id) {
    if (!ROOM_ID.test(id)) return { status: 404, error: "Class link not found." };
    let room = rooms.get(id);
    if (!room) {
      const meta = first(await sbRest(`class_rooms?select=*&id=eq.${encodeURIComponent(id)}`));
      if (!meta) return { status: 404, error: "Class link not found." };
      if (meta.ended_at) return { status: 410, error: "This class has ended." };
      if (Date.parse(meta.expires_at) <= Date.now()) return { status: 410, error: "This class link has expired (links are valid for 3 hours)." };
      room = { meta, peers: new Map(), chat: [], timer: null };
      room.timer = setTimeout(() => end(id, "This class link has expired (links are valid for 3 hours).", true), Math.min(Date.parse(meta.expires_at) - Date.now(), 2_000_000_000));
      rooms.set(id, room);
    } else if (Date.parse(room.meta.expires_at) <= Date.now()) {
      end(id, "This class link has expired (links are valid for 3 hours).", true);
      return { status: 410, error: "This class link has expired (links are valid for 3 hours)." };
    }
    return { room };
  }

  async function identify(req, meta) {
    const tid = readToken(req, "tutor");
    if (tid && tid === meta.tutor_id) {
      const t = first(await sbRest(`tutors?select=id,full_name,active&id=eq.${tid}`));
      if (t && t.active) return { role: "host", id: tid, name: t.full_name };
    }
    const sid = readToken(req, "student");
    if (sid) {
      const ctx = await c.studentContext(sid);
      if (ctx && (!meta.course_id || ctx.a.course_id === meta.course_id)) return { role: "student", id: sid, name: ctx.a.full_name };
    }
    return null;
  }
  const sameSite = (req) => {
    if (!req.headers.origin) return true;
    try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
  };
  const eqSecret = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  async function handle(req, res, p) {
    const m = p.match(/^\/api\/room\/([^/]+)\/(info|events|send)$/);
    if (!m) return false;
    const [, id, action] = m;
    if (!c.SUPABASE_URL() || !c.SERVICE()) { json(res, 500, { error: "Server is missing Supabase settings" }); return true; }

    // "send" is called many times a second (ICE candidates): authenticate it with the per-connection secret only, no database work
    if (action === "send") {
      const cached = rooms.get(id);
      if (!cached) { json(res, 410, { error: "This class has ended." }); return true; }
      if (Date.parse(cached.meta.expires_at) <= Date.now()) { end(id, "This class link has expired (links are valid for 3 hours).", true); json(res, 410, { error: "This class link has expired." }); return true; }
    }
    const L = action === "send" ? { room: rooms.get(id) } : await load(id);
    if (!L.room) { json(res, L.status, { error: L.error }); return true; }
    const room = L.room, meta = room.meta;
    const who = action === "send" ? null : await identify(req, meta);
    if (action !== "send" && !who) { json(res, 401, { error: "Please log in as a student of this class, or as the lecturer who created the link.", login: true }); return true; }

    if (action === "info" && req.method === "GET") {
      json(res, 200, { title: meta.title, mode: meta.mode, expires_at: meta.expires_at, role: who.role, name: who.name, people: room.peers.size });
      return true;
    }

    // ------------------------------------------------ live event stream
    if (action === "events" && req.method === "GET") {
      if (who.role === "student" && room.peers.size >= MAX_PEERS[meta.mode]) { json(res, 409, { error: "This class is full." }); return true; }
      if (who.role === "host") for (const old of [...room.peers.values()]) if (old.role === "host") { write(old, "kicked", { message: "You opened this class in another window." }); clearInterval(old.ka); try { old.res.end(); } catch (e) { /* closed */ } room.peers.delete(old.pid); broadcast(room, "peer-left", { id: old.pid }); }
      const peer = { pid: crypto.randomBytes(6).toString("hex"), secret: crypto.randomBytes(16).toString("hex"), res, name: who.name, role: who.role, uid: who.id, muted: who.role === "student", hostMuted: false, hand: false };
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no", "X-Content-Type-Options": "nosniff" });
      res.write("retry: 3000\n\n");
      // a student who reconnects must not become un-muted by a refresh
      for (const old of [...room.peers.values()]) if (old.uid === peer.uid && old.role === "student") { peer.hostMuted = old.hostMuted; peer.muted = peer.muted || old.hostMuted; try { old.res.end(); } catch (e) { /* closed */ } clearInterval(old.ka); room.peers.delete(old.pid); broadcast(room, "peer-left", { id: old.pid }); }
      write(peer, "welcome", { pid: peer.pid, secret: peer.secret, you: publicPeer(peer), title: meta.title, mode: meta.mode, expires_at: meta.expires_at, iceServers: ice(), peers: [...room.peers.values()].map(publicPeer), chat: room.chat.slice(-50) });
      room.peers.set(peer.pid, peer);
      broadcast(room, "peer-joined", publicPeer(peer), peer.pid);
      peer.ka = setInterval(() => { try { res.write(": ping\n\n"); } catch (e) { /* closed */ } }, 15000);
      req.on("close", () => {
        clearInterval(peer.ka);
        if (room.peers.get(peer.pid) === peer) { room.peers.delete(peer.pid); broadcast(room, "peer-left", { id: peer.pid }); }
      });
      return true;
    }

    // ------------------------------------------------ messages from a participant
    if (action === "send" && req.method === "POST") {
      if (!sameSite(req)) { json(res, 403, { error: "Forbidden" }); return true; }
      let body; try { body = await readBody(req, 64_000); } catch (e) { json(res, 400, { error: String(e.message) }); return true; }
      const me = room.peers.get(String(body.pid || ""));
      if (!me || !eqSecret(me.secret, body.secret || "")) { json(res, 403, { error: "Not in this class. Please rejoin." }); return true; }
      const isHost = me.role === "host";
      const target = body.to ? room.peers.get(String(body.to)) : null;
      const type = String(body.type || "");

      if (type === "signal") {
        if (!target) { json(res, 200, { ok: false }); return true; }
        write(target, "signal", { from: me.pid, data: body.data });
      } else if (type === "chat") {
        const text = String(body.text || "").trim().slice(0, 500);
        if (!text) { json(res, 400, { error: "Empty message" }); return true; }
        const msg = { from: me.pid, name: me.name, role: me.role, text, ts: Date.now() };
        room.chat.push(msg); if (room.chat.length > 100) room.chat.shift();
        broadcast(room, "chat", msg);
      } else if (type === "state") {
        // a student the lecturer has muted cannot switch their own mic back on
        const wantMuted = body.muted === true || (me.hostMuted && me.role === "student");
        me.muted = wantMuted; me.hand = !!body.hand;
        broadcast(room, "peer-state", publicPeer(me));
      } else if (isHost && type === "mute" && target && target.role === "student") {
        target.hostMuted = true; target.muted = true;
        write(target, "command", { cmd: "mute" });
        broadcast(room, "peer-state", publicPeer(target));
      } else if (isHost && type === "mute_all") {
        for (const s of room.peers.values()) if (s.role === "student") { s.hostMuted = true; s.muted = true; write(s, "command", { cmd: "mute" }); broadcast(room, "peer-state", publicPeer(s)); }
      } else if (isHost && type === "unmute_ok") {
        const list = body.to === "all" ? [...room.peers.values()].filter((s) => s.role === "student") : target && target.role === "student" ? [target] : [];
        for (const s of list) { s.hostMuted = false; s.hand = false; write(s, "command", { cmd: "unmute_ok" }); broadcast(room, "peer-state", publicPeer(s)); }
      } else if (isHost && type === "kick" && target && target.role === "student") {
        write(target, "kicked", { message: "The lecturer removed you from this class." });
        clearInterval(target.ka); try { target.res.end(); } catch (e) { /* closed */ }
        room.peers.delete(target.pid); broadcast(room, "peer-left", { id: target.pid });
      } else if (isHost && type === "end") {
        end(meta.id, "The lecturer ended the class.", true);
      } else {
        json(res, 403, { error: "Not allowed" }); return true;
      }
      json(res, 200, { ok: true });
      return true;
    }
    json(res, 405, { error: "Method not allowed" });
    return true;
  }

  return { handle, end: (id, msg) => end(id, msg, false) };
};
