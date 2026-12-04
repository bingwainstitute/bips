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

  const roomCourses = (m) => [...new Set([m.course_id, ...(Array.isArray(m.course_ids) ? m.course_ids : [])].filter(Boolean))];
  // returns { who } when allowed, otherwise { status, error }
  async function identify(req, meta) {
    const tid = readToken(req, "tutor");
    if (tid && tid === meta.tutor_id) {
      const t = first(await sbRest(`tutors?select=id,full_name,active&id=eq.${tid}`));
      if (t && t.active) return { who: { role: "host", id: tid, name: t.full_name } };
    }
    const sid = readToken(req, "student");
    if (sid) {
      const ctx = await c.studentContext(sid);
      if (ctx) {
        const allowed = roomCourses(meta);
        if (!allowed.length || allowed.includes(ctx.a.course_id)) return { who: { role: "student", id: sid, name: ctx.a.full_name } };
        const names = ((await sbRest("courses?select=id,name")) || []).filter((x) => allowed.includes(x.id)).map((x) => x.name);
        return { status: 403, wrongClass: true, error: `You are logged in as ${ctx.a.full_name}, who is registered for "${ctx.a.course_name}". This class is for: ${names.join(", ") || "another class"}. If you have another account, log out and log in with it.` };
      }
    }
    if (tid) return { status: 403, error: "This class link belongs to another lecturer." };
    return { status: 401, login: true, error: "Please log in as a student of this class, or as the lecturer who created the link." };
  }
  const sameSite = (req) => {
    if (!req.headers.origin) return true;
    try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
  };
  const eqSecret = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };


  // ======================================================================
  // LiveKit (optional). When LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET are set, video and audio
  // classes run on LiveKit (an SFU: better video, student cameras, bigger classes). Text classes and
  // setups without LiveKit keep using the built-in engine above.
  // ======================================================================
  const lkOn = () => !!(env("LIVEKIT_URL") && env("LIVEKIT_API_KEY") && env("LIVEKIT_API_SECRET"));
  const engineOf = (meta) => (lkOn() && meta.mode !== "text" ? "livekit" : "p2p");
  const b64u = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
  function jwt(payload) {
    const head = b64u({ alg: "HS256", typ: "JWT" }), body = b64u(payload);
    return `${head}.${body}.${crypto.createHmac("sha256", env("LIVEKIT_API_SECRET")).update(head + "." + body).digest("base64url")}`;
  }
  const lkHttp = () => env("LIVEKIT_URL").replace(/^wss:/i, "https:").replace(/^ws:/i, "http:").replace(/\/+$/, "");
  async function lkRpc(method, room, body) {
    const now = Math.floor(Date.now() / 1000);
    const token = jwt({ iss: env("LIVEKIT_API_KEY"), sub: "bips-server", nbf: now - 10, exp: now + 120, video: { room, roomCreate: true, roomAdmin: true, roomList: true } });
    const r = await fetch(`${lkHttp()}/twirp/livekit.RoomService/${method}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw new Error(`LiveKit ${method} failed (${r.status}): ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : {};
  }
  const lkRooms = new Map();            // id -> { timer, muted:Set(identity) }
  function lkState(id, meta) {
    let st = lkRooms.get(id);
    if (!st) {
      st = { muted: new Set(), timer: null };
      const ms = Date.parse(meta.expires_at) - Date.now();
      st.timer = setTimeout(() => lkEnd(id, true), Math.max(0, Math.min(ms, 2_000_000_000)));
      lkRooms.set(id, st);
    }
    return st;
  }
  async function lkEnd(id, markDb) {
    const st = lkRooms.get(id); if (st) { clearTimeout(st.timer); lkRooms.delete(id); }
    try { await lkRpc("DeleteRoom", id, { room: id }); } catch (e) { /* room already empty */ }
    if (markDb) sbRest(`class_rooms?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ ended_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } }).catch(() => {});
  }
  // after a restart of this server, make sure open LiveKit classes still expire on time
  async function restore() {
    if (!lkOn()) return;
    const rows = (await sbRest("class_rooms?select=*&ended_at=is.null")) || [];
    for (const r of rows) {
      if (r.mode === "text") continue;
      if (Date.parse(r.expires_at) <= Date.now()) lkEnd(r.id, true); else lkState(r.id, r);
    }
  }
  async function lkControl(roomId, action, identity) {
    const st = lkRooms.get(roomId);
    const muteOne = async (ident) => {
      try { // silence anything currently being sent, then block publishing until the lecturer allows it
        const list = await lkRpc("ListParticipants", roomId, { room: roomId });
        const p = (list.participants || []).find((x) => x.identity === ident);
        for (const t of (p && p.tracks) || []) if (!t.muted && String(t.type).toUpperCase() !== "DATA") await lkRpc("MutePublishedTrack", roomId, { room: roomId, identity: ident, track_sid: t.sid, muted: true }).catch(() => {});
      } catch (e) { /* participant may have left */ }
      if (st) st.muted.add(ident);
      await lkRpc("UpdateParticipant", roomId, { room: roomId, identity: ident, permission: { can_subscribe: true, can_publish: false, can_publish_data: true } });
    };
    const allowOne = async (ident) => {
      if (st) st.muted.delete(ident);
      await lkRpc("UpdateParticipant", roomId, { room: roomId, identity: ident, permission: { can_subscribe: true, can_publish: true, can_publish_data: true, can_publish_sources: ["MICROPHONE", "CAMERA"] } });
    };
    const students = async () => ((await lkRpc("ListParticipants", roomId, { room: roomId })).participants || []).map((p) => p.identity).filter((i) => i.startsWith("s:"));
    if (action === "mute" && identity && identity.startsWith("s:")) return muteOne(identity);
    if (action === "unmute_ok" && identity && identity.startsWith("s:")) return allowOne(identity);
    if (action === "mute_all") { for (const i of await students()) await muteOne(i); return; }
    if (action === "allow_all") { for (const i of await students()) await allowOne(i); return; }
    if (action === "kick" && identity && identity.startsWith("s:")) return lkRpc("RemoveParticipant", roomId, { room: roomId, identity });
    throw new Error("Unknown action");
  }

  async function handle(req, res, p) {
    const m = p.match(/^\/api\/room\/([^/]+)\/(info|events|send|token|lk)$/);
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
    const idn = action === "send" ? {} : await identify(req, meta);
    const who = idn.who;
    if (action !== "send" && !who) { json(res, idn.status || 401, { error: idn.error, login: !!idn.login, wrongClass: !!idn.wrongClass }); return true; }

    if (action === "info" && req.method === "GET") {
      json(res, 200, { title: meta.title, mode: meta.mode, expires_at: meta.expires_at, role: who.role, name: who.name, people: room.peers.size, engine: engineOf(meta) });
      return true;
    }


    // ------------------------------------------------ LiveKit: join token
    if (action === "token" && req.method === "POST") {
      if (engineOf(meta) !== "livekit") { json(res, 400, { error: "This class does not use LiveKit." }); return true; }
      if (!sameSite(req)) { json(res, 403, { error: "Forbidden" }); return true; }
      const st = lkState(id, meta);
      const now = Math.floor(Date.now() / 1000), exp = Math.floor(Date.parse(meta.expires_at) / 1000);
      const isHost = who.role === "host", identity = (isHost ? "h:" : "s:") + who.id;
      const muted = !isHost && st.muted.has(identity);
      const grant = { room: id, roomJoin: true, canSubscribe: true, canPublishData: true, canPublish: !muted,
        canPublishSources: isHost ? ["microphone", "camera", "screen_share", "screen_share_audio"] : ["microphone", "camera"] };
      const token = jwt({ iss: env("LIVEKIT_API_KEY"), sub: identity, name: who.name, nbf: now - 10, exp: Math.max(now + 60, exp), video: grant, metadata: JSON.stringify({ role: who.role }) });
      json(res, 200, { url: env("LIVEKIT_URL"), token, identity, role: who.role, name: who.name, muted, mode: meta.mode, title: meta.title, expires_at: meta.expires_at });
      return true;
    }
    // ------------------------------------------------ LiveKit: lecturer controls (mute / allow / remove / end)
    if (action === "lk" && req.method === "POST") {
      if (engineOf(meta) !== "livekit") { json(res, 400, { error: "This class does not use LiveKit." }); return true; }
      if (!sameSite(req)) { json(res, 403, { error: "Forbidden" }); return true; }
      if (who.role !== "host") { json(res, 403, { error: "Only the lecturer can do that." }); return true; }
      let body; try { body = await readBody(req, 4_000); } catch (e) { json(res, 400, { error: String(e.message) }); return true; }
      try {
        if (body.action === "end") { await lkEnd(id, true); end(id, "The lecturer ended the class.", false); }
        else await lkControl(id, String(body.action || ""), String(body.identity || ""));
        json(res, 200, { ok: true });
      } catch (e) { json(res, 502, { error: e.message }); }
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

  return { handle, restore, end: (id, msg) => { end(id, msg, false); if (lkRooms.has(id) || lkOn()) lkEnd(id, false); } };
};
