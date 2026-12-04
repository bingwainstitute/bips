/* BIPS online class on LiveKit (video / audio). Used automatically when the server has LiveKit keys.
   The server decides who may join, makes the join token, and does the lecturer's mute / remove / end. */
(() => {
  const L = window.LivekitClient;
  const { Room, RoomEvent, Track, VideoPresets } = L;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const roomId = new URLSearchParams(location.search).get("room") || "";
  const API = `/api/room/${encodeURIComponent(roomId)}`;

  let info, room, role = "student", mode = "video", expiresAt = 0, closed = false, stageTrack = null;
  const hands = new Set();                       // identities with a raised hand
  const tiles = new Map();                       // identity -> { el, track }
  let myHand = false;
  const isHostId = (id) => String(id).startsWith("h:");
  const me = () => room.localParticipant;
  const canPublish = () => !me().permissions || me().permissions.canPublish !== false;

  const post = async (path, body) => {
    const r = await fetch(API + path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "Request failed");
    return d;
  };
  function notice(t) { const n = $("#notice"); n.textContent = t; n.hidden = false; clearTimeout(notice.t); notice.t = setTimeout(() => (n.hidden = true), 9000); }

  // ---------------------------------------------------------------- lobby
  async function init() {
    const r = await fetch(`${API}/info`, { credentials: "same-origin" }); info = await r.json();
    role = info.role; mode = info.mode; expiresAt = Date.parse(info.expires_at);
    $("#lTitle").textContent = info.title;
    $("#lSub").innerHTML = `${role === "host" ? "You are the <b>lecturer</b>" : "Joining as <b>" + esc(info.name) + "</b>"} · ${mode === "video" ? "🎥 Video class" : "🎙 Audio class"}<br><small>This link expires at ${new Date(expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>`;
    $("#lMsg").innerHTML = `<p class="muted" style="font-size:.9rem">${role === "host" ? "Your browser will ask to use your microphone" + (mode === "video" ? " and camera" : "") + "." : "You join with your microphone off. Turn it on when you want to speak."}</p>`;
    $("#lActions").innerHTML = `<button class="btn btn-gold" id="joinBtn">${role === "host" ? "Start class" : "Join class"}</button>`;
    $("#joinBtn").onclick = join;
  }

  async function join() {
    const btn = $("#joinBtn"); btn.disabled = true; btn.textContent = "Joining…";
    let t;
    try { t = await post("/token"); } catch (e) { $("#lMsg").innerHTML = `<div class="alert alert-err">${esc(e.message)}</div>`; btn.disabled = false; btn.textContent = "Try again"; return; }
    room = new Room({ adaptiveStream: true, dynacast: true, videoCaptureDefaults: { resolution: VideoPresets.h540.resolution }, publishDefaults: { simulcast: true }, audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    bind();
    try { await room.connect(t.url, t.token); }
    catch (e) { $("#lMsg").innerHTML = `<div class="alert alert-err">Could not connect to the class server. ${esc(e.message || "")}</div>`; btn.disabled = false; btn.textContent = "Try again"; return; }
    try { await room.startAudio(); } catch (e) { /* needs a click, we have one */ }
    $("#lobby").hidden = true; $("#app").hidden = false;
    $("#title").textContent = info.title; $("#modeTag").textContent = mode;
    $("#grid").hidden = mode !== "video";
    buildBar(); tick(); setInterval(tick, 1000);
    if (role === "host") {
      try { await me().setMicrophoneEnabled(true); } catch (e) { notice("Microphone not available. Students will not hear you."); }
      if (mode === "video") { try { await me().setCameraEnabled(true); } catch (e) { notice("Camera not available, the class will be audio only."); } }
    }
    refresh();
  }

  // ---------------------------------------------------------------- room events
  function bind() {
    room
      .on(RoomEvent.TrackSubscribed, (track) => { if (track.kind === Track.Kind.Audio) { const el = track.attach(); el.dataset.lk = track.sid; $("#audios").appendChild(el); } refresh(); })
      .on(RoomEvent.TrackUnsubscribed, (track) => { track.detach().forEach((el) => el.remove()); refresh(); })
      .on(RoomEvent.LocalTrackPublished, refresh).on(RoomEvent.LocalTrackUnpublished, refresh)
      .on(RoomEvent.TrackMuted, refresh).on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.ParticipantConnected, (p) => { sys(`${p.name || p.identity} joined`); refresh(); })
      .on(RoomEvent.ParticipantDisconnected, (p) => { sys(`${p.name || p.identity} left`); hands.delete(p.identity); refresh(); })
      .on(RoomEvent.ParticipantPermissionsChanged, (prev, p) => {
        if (p === me() || (p && p.identity === me().identity)) {
          if (!canPublish()) notice("The lecturer muted your microphone."); else if (prev && prev.canPublish === false) notice("The lecturer says you may unmute now.");
        }
        refresh();
      })
      .on(RoomEvent.ActiveSpeakersChanged, (sp) => { const ids = new Set(sp.map((x) => x.identity)); tiles.forEach((t, id) => t.el.classList.toggle("speaking", ids.has(id))); })
      .on(RoomEvent.DataReceived, (payload, p) => {
        let m; try { m = JSON.parse(new TextDecoder().decode(payload)); } catch (e) { return; }
        if (!p) return;
        if (m.t === "chat") addMsg({ name: p.name || p.identity, role: isHostId(p.identity) ? "host" : "student", text: String(m.text || "").slice(0, 500), ts: Date.now() });
        if (m.t === "hand") { if (m.on) hands.add(p.identity); else hands.delete(p.identity); refresh(); }
      })
      .on(RoomEvent.Reconnecting, () => ($("#net").textContent = "Reconnecting…"))
      .on(RoomEvent.Reconnected, () => ($("#net").textContent = ""))
      .on(RoomEvent.Disconnected, () => { if (!closed) finish(Date.now() >= expiresAt ? "This class link has expired (links are valid for 3 hours)." : "The class has ended."); });
  }

  // ---------------------------------------------------------------- video + people
  const hostP = () => (role === "host" ? me() : [...room.remoteParticipants.values()].find((p) => isHostId(p.identity)));
  const trackOf = (p, src) => { const pub = p && p.getTrackPublication(src); return pub && pub.track ? pub.track : null; };
  function refresh() {
    if (!room) return;
    // stage: the lecturer's screen share if there is one, otherwise their camera
    const h = hostP(), v = $("#hostVideo");
    const tr = h ? trackOf(h, Track.Source.ScreenShare) || trackOf(h, Track.Source.Camera) : null;
    if (tr !== stageTrack) { if (stageTrack) stageTrack.detach(v); if (tr) tr.attach(v); stageTrack = tr; }
    v.muted = role === "host";
    $("#noHost").hidden = !!tr;
    $("#noHost").textContent = !h ? "Waiting for the lecturer…" : mode === "audio" ? "🎙 Audio class: the lecturer is speaking" : "The lecturer's camera is off";
    $("#hostName").textContent = h ? (h.name || "") + (role === "host" ? " (you)" : "") : "";
    // thumbnails: students who turned their camera on
    const all = [me(), ...room.remoteParticipants.values()].filter((p) => !isHostId(p.identity));
    const wanted = new Set();
    for (const p of all) {
      const t = trackOf(p, Track.Source.Camera);
      if (!t || (t.isMuted && p.isCameraEnabled === false)) continue;
      wanted.add(p.identity);
      let tile = tiles.get(p.identity);
      if (!tile || tile.track !== t) {
        if (tile) { tile.track.detach(tile.el.querySelector("video")); tile.el.remove(); }
        const el = document.createElement("div"); el.className = "cr-tile";
        el.innerHTML = `<video autoplay playsinline muted></video><span>${esc(p.name || p.identity)}${p === me() ? " (you)" : ""}</span>`;
        t.attach(el.querySelector("video")); $("#grid").appendChild(el);
        tiles.set(p.identity, { el, track: t });
      }
    }
    tiles.forEach((tile, id) => { if (!wanted.has(id)) { tile.track.detach(tile.el.querySelector("video")); tile.el.remove(); tiles.delete(id); } });
    renderPeople(); updateBar();
  }
  function renderPeople() {
    const all = [me(), ...room.remoteParticipants.values()];
    const sorted = all.sort((a, b) => (isHostId(a.identity) ? -1 : isHostId(b.identity) ? 1 : (a.name || "").localeCompare(b.name || "")));
    $("#count").textContent = sorted.length;
    $("#people").innerHTML = sorted.map((p) => {
      const host = isHostId(p.identity), locked = !host && p.permissions && p.permissions.canPublish === false;
      const ico = host ? "" : locked ? "🔇" : p.isMicrophoneEnabled ? "🎙" : "🔈";
      const ctl = role === "host" && !host ? `<button data-a="${locked ? "allow" : "mute"}" data-id="${esc(p.identity)}">${locked ? "Allow mic" : "Mute"}</button><button data-a="kick" data-id="${esc(p.identity)}">Remove</button>` : "";
      return `<li><span class="nm">${esc(p.name || p.identity)}${p === me() ? " (you)" : ""}</span><span class="role ${host ? "host" : "student"}">${host ? "Lecturer" : "Student"}</span>${hands.has(p.identity) ? "✋" : ""}<span>${ico}</span>${p.isCameraEnabled && !host ? "<span>📷</span>" : ""}${ctl}</li>`;
    }).join("");
  }
  const lk = async (action, identity) => { try { await post("/lk", { action, identity }); } catch (e) { notice(e.message); } };
  $("#people").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const a = b.dataset.a, id = b.dataset.id;
    if (a === "mute") lk("mute", id); else if (a === "allow") lk("unmute_ok", id); else if (a === "kick" && confirm("Remove this student from the class?")) lk("kick", id);
  });
  $("#muteAll").onclick = () => lk("mute_all");
  $("#allowAll").onclick = () => lk("allow_all");
  $$(".cr-tabs button").forEach((b) => b.addEventListener("click", () => {
    $$(".cr-tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("#chatPanel").hidden = b.dataset.tab !== "chat"; $("#peoplePanel").hidden = b.dataset.tab !== "people";
  }));

  // ---------------------------------------------------------------- controls
  const sendData = (obj) => me().publishData(new TextEncoder().encode(JSON.stringify(obj)), { reliable: true, topic: obj.t }).catch(() => {});
  function buildBar() {
    $("#bar").innerHTML = `<button id="bMic"></button><button id="bCam"></button>` + (role === "host" && mode === "video" ? `<button id="bShare">🖥 Share screen</button>` : "")
      + (role === "student" ? `<button id="bHand">✋ Raise hand</button>` : "") + `<button id="bLeave">Leave</button>` + (role === "host" ? `<button id="bEnd" class="danger">End class for everyone</button>` : "");
    if (mode === "audio") $("#bCam").remove();
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on("#bMic", async () => {
      if (!canPublish()) return notice("The lecturer has muted you. Raise your hand to ask to speak.");
      try { await me().setMicrophoneEnabled(!me().isMicrophoneEnabled); } catch (e) { notice("Could not use the microphone. Check browser permission."); }
      refresh();
    });
    on("#bCam", async () => {
      if (!canPublish()) return notice("The lecturer has muted you. Raise your hand to ask to speak.");
      try { await me().setCameraEnabled(!me().isCameraEnabled); } catch (e) { notice("Could not use the camera. Check browser permission."); }
      refresh();
    });
    on("#bShare", async () => { try { await me().setScreenShareEnabled(!me().isScreenShareEnabled); } catch (e) { /* cancelled */ } refresh(); });
    on("#bHand", () => { myHand = !myHand; if (myHand) hands.add(me().identity); else hands.delete(me().identity); sendData({ t: "hand", on: myHand }); refresh(); });
    on("#bLeave", () => { if (confirm("Leave this class?")) { closed = true; room.disconnect(); location.href = role === "host" ? "tutor.html" : "student.html"; } });
    on("#bEnd", async () => { if (confirm("End this class for everyone?")) { await lk("end"); } });
    updateBar();
  }
  function updateBar() {
    if (!room) return;
    const mic = $("#bMic"), locked = role === "student" && !canPublish();
    if (mic) { const live = me().isMicrophoneEnabled; mic.className = live ? "on" : "off"; mic.disabled = locked; mic.textContent = locked ? "🔇 Muted by lecturer" : live ? "🎙 Mute me" : "🔇 Unmute me"; }
    const cam = $("#bCam"); if (cam) { const on = me().isCameraEnabled; cam.className = on ? "on" : "off"; cam.disabled = locked; cam.textContent = on ? "📷 Camera on" : "📷 Camera off"; }
    const sh = $("#bShare"); if (sh) { sh.className = me().isScreenShareEnabled ? "on" : ""; sh.textContent = me().isScreenShareEnabled ? "🖥 Stop sharing" : "🖥 Share screen"; }
    const hd = $("#bHand"); if (hd) { hd.className = myHand ? "on" : ""; hd.textContent = myHand ? "✋ Lower hand" : "✋ Raise hand"; }
    $("#hostTools").hidden = role !== "host";
  }

  // ---------------------------------------------------------------- chat, timer, finish
  function addMsg(m) {
    const box = $("#msgs"), d = document.createElement("div");
    d.className = "cr-msg " + (m.role === "host" ? "host" : "");
    d.innerHTML = `<b>${esc(m.name)}</b><small>${new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small><br>${esc(m.text)}`;
    box.appendChild(d); box.scrollTop = box.scrollHeight;
  }
  function sys(t) { const box = $("#msgs"), d = document.createElement("div"); d.className = "cr-msg sys"; d.textContent = t; box.appendChild(d); box.scrollTop = box.scrollHeight; }
  $("#chatForm").addEventListener("submit", (e) => {
    e.preventDefault(); const i = $("#chatInput"), t = i.value.trim(); if (!t || !room) return; i.value = "";
    sendData({ t: "chat", text: t.slice(0, 500) }); addMsg({ name: info.name, role, text: t.slice(0, 500), ts: Date.now() });
  });
  function tick() {
    const left = expiresAt - Date.now(), el = $("#timer");
    if (left <= 0) { el.textContent = "Link expired"; return; }
    const h = Math.floor(left / 3600000), m = Math.floor(left / 60000) % 60, s = Math.floor(left / 1000) % 60;
    el.textContent = `Link expires in ${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`; el.classList.toggle("low", left < 10 * 60000);
  }
  function finish(msg) {
    closed = true; try { room && room.disconnect(); } catch (e) { /* closed */ }
    $("#endedMsg").textContent = msg; $("#endedBack").href = role === "host" ? "tutor.html" : "student.html"; $("#ended").hidden = false;
  }
  init();
})();
