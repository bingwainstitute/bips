/* BIPS online class (video / audio / text). Browsers connect to each other with WebRTC;
   the server only relays the setup messages and enforces who may mute whom. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const roomId = new URLSearchParams(location.search).get("room") || "";
  const API = `/api/room/${encodeURIComponent(roomId)}`;

  let info = null, es = null, pid = "", secret = "", iceServers = [];
  let role = "student", mode = "video", expiresAt = 0, closed = false;
  const peers = new Map();                    // pid -> { info, pc, stream, queue, audioEl }
  const local = { stream: null, audio: null, video: null, screen: null };
  const state = { muted: true, hostMuted: false, hand: false };
  const activeVideo = () => local.screen || local.video || null;

  // ---------------------------------------------------------------- lobby
  const lobbyMsg = (html) => { $("#lMsg").innerHTML = html; };
  async function init() {
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(roomId)) { $("#lSub").textContent = "This class link is not valid."; return; }
    let r, d;
    try { r = await fetch(`${API}/info`, { credentials: "same-origin" }); d = await r.json(); } catch (e) { $("#lSub").textContent = "Could not reach the server. Check your internet and refresh."; return; }
    if (r.status === 401) {
      const next = encodeURIComponent(`classroom.html?room=${roomId}`);
      $("#lSub").textContent = "Please log in to join this class.";
      $("#lActions").innerHTML = `<a class="btn btn-gold" href="student-login.html?next=${next}">🎓 Student login</a><a class="btn btn-outline-light" href="tutor-login.html?next=${next}" style="border:1px solid #2f4478;color:#fff">Lecturer login</a>`;
      return;
    }
    if (r.status === 403) {
      $("#lTitle").textContent = "You can't join this class";
      $("#lSub").textContent = d.error || "This account is not part of this class.";
      const next = encodeURIComponent(`classroom.html?room=${roomId}`);
      $("#lActions").innerHTML = `<button class="btn btn-gold" id="swBtn">Log out and use another account</button><a class="btn" href="student.html" style="border:1px solid #2f4478;color:#fff">My portal</a>`;
      $("#swBtn").onclick = async () => { try { await fetch("/api/student/logout", { method: "POST", credentials: "same-origin" }); } catch (e) {} location.href = `student-login.html?next=${next}`; };
      return;
    }
    if (!r.ok) { $("#lTitle").textContent = "Class not available"; $("#lSub").textContent = d.error || "This class link cannot be used."; $("#lActions").innerHTML = `<a class="btn btn-gold" href="index.html">Back to website</a>`; return; }
    info = d; role = d.role; mode = d.mode; expiresAt = Date.parse(d.expires_at);
    $("#lTitle").textContent = d.title;
    $("#lSub").innerHTML = `${role === "host" ? "You are the <b>lecturer</b>" : "Joining as <b>" + esc(d.name) + "</b>"} · ${mode === "video" ? "🎥 Video class" : mode === "audio" ? "🎙 Audio class" : "💬 Text class"}<br><small>This link expires at ${new Date(expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>`;
    const tip = mode === "text" ? "" : role === "host" ? "Your browser will ask to use your microphone" + (mode === "video" ? " and camera" : "") + "." : "Your browser may ask to use your microphone. You join muted.";
    lobbyMsg(tip ? `<p class="muted" style="font-size:.9rem">${tip}</p>` : "");
    $("#lActions").innerHTML = `<button class="btn btn-gold" id="joinBtn">${role === "host" ? "Start class" : "Join class"}</button>`;
    $("#joinBtn").onclick = join;
  }

  // ---------------------------------------------------------------- media
  async function getMedia() {
    const gum = (c) => navigator.mediaDevices.getUserMedia(c);
    try {
      if (!navigator.mediaDevices) throw new Error("no media");
      if (role === "host" && mode === "video") {
        try { local.stream = await gum({ audio: true, video: { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24 } } }); }
        catch (e) { local.stream = await gum({ audio: true }); notice("Camera not available, the class will be audio only."); }
      } else local.stream = await gum({ audio: true });
    } catch (e) { local.stream = null; notice(role === "host" ? "Microphone not available. Students will see you in the chat only." : "No microphone found, you can still listen and use the chat."); }
    local.audio = local.stream ? local.stream.getAudioTracks()[0] || null : null;
    local.video = local.stream ? local.stream.getVideoTracks()[0] || null : null;
    if (local.audio && role === "student") local.audio.enabled = false;   // students always start muted
    state.muted = local.audio ? !local.audio.enabled : true;
  }
  function notice(t) { const n = $("#notice"); n.textContent = t; n.hidden = false; clearTimeout(notice.t); notice.t = setTimeout(() => (n.hidden = true), 9000); }

  async function join() {
    $("#joinBtn").disabled = true; $("#joinBtn").textContent = "Joining…";
    if (mode !== "text") await getMedia();
    $("#lobby").hidden = true; $("#app").hidden = false;
    document.body.classList.toggle("text", mode === "text");
    $("#title").textContent = info.title;
    $("#modeTag").textContent = mode;
    if (role === "host" && local.stream) { const v = $("#hostVideo"); v.muted = true; v.srcObject = local.stream; $("#noHost").hidden = !!local.video; $("#noHost").textContent = "🎙 You are live (audio class)"; }
    if (mode === "audio") { $("#noHost").classList.add("audio"); $("#noHost").textContent = role === "host" ? "🎙 You are live" : "🎙 Audio class: waiting for the lecturer…"; }
    $("#hostName").textContent = role === "host" ? info.name + " (you)" : "";
    buildBar(); tick(); setInterval(tick, 1000);
    connect();
  }

  // ---------------------------------------------------------------- server connection
  function connect() {
    es = new EventSource(`${API}/events`);
    es.addEventListener("welcome", (e) => onWelcome(JSON.parse(e.data)));
    es.addEventListener("peer-joined", (e) => { const p = JSON.parse(e.data); addPeer(p); sys(`${p.name} joined`); renderPeople(); });
    es.addEventListener("peer-left", (e) => { const { id } = JSON.parse(e.data); const p = peers.get(id); if (p) sys(`${p.info.name} left`); dropPeer(id); renderPeople(); });
    es.addEventListener("peer-state", (e) => onPeerState(JSON.parse(e.data)));
    es.addEventListener("signal", (e) => onSignal(JSON.parse(e.data)));
    es.addEventListener("chat", (e) => addMsg(JSON.parse(e.data)));
    es.addEventListener("command", (e) => onCommand(JSON.parse(e.data)));
    es.addEventListener("kicked", (e) => finish(JSON.parse(e.data).message || "You were removed from this class."));
    es.addEventListener("ended", (e) => finish(JSON.parse(e.data).message || "The class has ended."));
    es.onopen = () => { $("#net").textContent = ""; };
    es.onerror = async () => {
      if (closed) return;
      $("#net").textContent = "Reconnecting…";
      if (es.readyState === EventSource.CLOSED) { // server refused: find out why
        try { const r = await fetch(`${API}/info`, { credentials: "same-origin" }); if (!r.ok) { const d = await r.json().catch(() => ({})); finish(d.error || "The class is no longer available."); } } catch (e) { /* offline, EventSource retries */ }
      }
    };
  }
  function send(type, to, data, extra) {
    return fetch(`${API}/send`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pid, secret, type, to, data, ...extra }) }).catch(() => {});
  }

  function onWelcome(w) {
    [...peers.keys()].forEach(dropPeer);
    pid = w.pid; secret = w.secret; iceServers = w.iceServers || []; expiresAt = Date.parse(w.expires_at);
    state.hostMuted = !!w.you.hostMuted;
    if (state.hostMuted && local.audio) { local.audio.enabled = false; state.muted = true; }
    $("#msgs").innerHTML = ""; (w.chat || []).forEach(addMsg);
    w.peers.forEach(addPeer);
    renderPeople(); updateBar();
    if (mode !== "text") w.peers.forEach((p) => callPeer(p.id));      // the newcomer starts the call to everybody already here
    if (local.audio) pushState();
  }
  function addPeer(p) {
    if (peers.has(p.id)) { peers.get(p.id).info = p; return; }
    peers.set(p.id, { info: p, pc: null, stream: new MediaStream(), queue: [], audioEl: null });
    if (p.role === "host") { $("#hostName").textContent = p.name; if (mode === "video") $("#noHost").textContent = "Connecting to the lecturer…"; }
  }
  function dropPeer(id) {
    const p = peers.get(id); if (!p) return;
    try { p.pc && p.pc.close(); } catch (e) { /* closed */ }
    if (p.audioEl) p.audioEl.remove();
    if (p.info.role === "host") { $("#hostVideo").srcObject = role === "host" ? local.stream : null; $("#noHost").hidden = false; $("#noHost").textContent = "The lecturer has disconnected. Waiting…"; }
    peers.delete(id);
  }
  function onPeerState(p) {
    const old = peers.get(p.id); if (old) old.info = p;
    if (p.id === pid) { state.hostMuted = p.hostMuted; state.muted = p.muted; state.hand = p.hand; updateBar(); }
    renderPeople();
  }

  // ---------------------------------------------------------------- WebRTC
  function makePC(id) {
    const p = peers.get(id);
    const pc = new RTCPeerConnection({ iceServers });
    p.pc = pc;
    pc.onicecandidate = (e) => { if (e.candidate) send("signal", id, { ice: e.candidate }); };
    pc.ontrack = (e) => { p.stream.addTrack(e.track); attachMedia(id); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected" && role === "host") capVideoBitrate(pc);
      if (pc.connectionState === "failed" && !closed) notice("A connection problem occurred with one participant. They can refresh the page to rejoin.");
    };
    return pc;
  }
  function capVideoBitrate(pc) {
    pc.getSenders().filter((s) => s.track && s.track.kind === "video").forEach(async (s) => {
      try { const prm = s.getParameters(); if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}]; prm.encodings[0].maxBitrate = 600000; await s.setParameters(prm); } catch (e) { /* not supported */ }
    });
  }
  async function callPeer(id) {
    const p = peers.get(id); if (!p) return;
    const pc = makePC(id);
    if (local.audio) pc.addTransceiver(local.audio, { direction: "sendrecv", streams: [local.stream] });
    else pc.addTransceiver("audio", { direction: "recvonly" });
    if (role === "host") pc.addTransceiver(activeVideo() || "video", { direction: "sendonly", streams: local.stream ? [local.stream] : [] });
    else if (p.info.role === "host" && mode === "video") pc.addTransceiver("video", { direction: "recvonly" });
    const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
    send("signal", id, { sdp: pc.localDescription });
  }
  async function onSignal({ from, data }) {
    const p = peers.get(from); if (!p || !data) return;
    try {
      if (data.sdp) {
        if (data.sdp.type === "offer") {
          if (p.pc) { try { p.pc.close(); } catch (e) { /* closed */ } }
          p.stream = new MediaStream(); const pc = makePC(from);
          await pc.setRemoteDescription(data.sdp);
          for (const t of pc.getTransceivers()) {
            const kind = t.receiver.track.kind;
            if (kind === "audio") { if (local.audio) { await t.sender.replaceTrack(local.audio); t.direction = "sendrecv"; } else t.direction = "recvonly"; }
            else if (role === "host") { await t.sender.replaceTrack(activeVideo()); t.direction = "sendonly"; }
            else t.direction = "recvonly";
          }
          const ans = await pc.createAnswer(); await pc.setLocalDescription(ans);
          send("signal", from, { sdp: pc.localDescription });
          flush(p);
        } else if (p.pc) { await p.pc.setRemoteDescription(data.sdp); flush(p); }
      } else if (data.ice) {
        if (p.pc && p.pc.remoteDescription) await p.pc.addIceCandidate(data.ice).catch(() => {}); else p.queue.push(data.ice);
      }
    } catch (e) { console.warn("signal error", e); }
  }
  function flush(p) { while (p.queue.length) p.pc.addIceCandidate(p.queue.shift()).catch(() => {}); }
  function attachMedia(id) {
    const p = peers.get(id); if (!p) return;
    if (p.info.role === "host") {
      const v = $("#hostVideo"); v.srcObject = p.stream; v.muted = false; v.play().catch(() => {});
      $("#noHost").hidden = mode === "video" ? p.stream.getVideoTracks().length > 0 : mode !== "audio" && true;
      if (mode === "audio") $("#noHost").textContent = "🎙 The lecturer is live";
    } else {
      if (!p.audioEl) { p.audioEl = document.createElement("audio"); p.audioEl.autoplay = true; $("#audios").appendChild(p.audioEl); }
      p.audioEl.srcObject = p.stream; p.audioEl.play && p.audioEl.play().catch(() => {});
    }
  }

  // ---------------------------------------------------------------- controls
  const pushState = () => send("state", null, null, { muted: state.muted, hand: state.hand });
  function setMic(on) {
    if (!local.audio) return notice("No microphone available.");
    if (on && state.hostMuted && role === "student") return notice("The lecturer has muted you. Raise your hand to ask to speak.");
    local.audio.enabled = on; state.muted = !on; updateBar(); pushState();
  }
  function onCommand({ cmd }) {
    if (cmd === "mute") { state.hostMuted = true; state.muted = true; if (local.audio) local.audio.enabled = false; notice("The lecturer muted your microphone."); }
    if (cmd === "unmute_ok") { state.hostMuted = false; state.hand = false; notice("The lecturer says you may unmute now."); }
    updateBar();
  }
  async function toggleShare() {
    if (local.screen) return stopShare();
    try {
      const ds = await navigator.mediaDevices.getDisplayMedia({ video: true });
      local.screen = ds.getVideoTracks()[0]; local.screen.onended = stopShare;
      swapVideo(local.screen);
    } catch (e) { /* cancelled */ }
    updateBar();
  }
  function stopShare() { if (local.screen) { local.screen.stop(); local.screen = null; } swapVideo(local.video); updateBar(); }
  function swapVideo(track) {
    peers.forEach((p) => p.pc && p.pc.getTransceivers().forEach((t) => { if (t.receiver.track.kind === "video" && t.currentDirection !== "stopped") t.sender.replaceTrack(track).catch(() => {}); }));
    const v = $("#hostVideo"); v.muted = true;
    v.srcObject = new MediaStream([...(track ? [track] : []), ...(local.audio ? [local.audio] : [])]);
  }
  function buildBar() {
    const b = $("#bar");
    b.innerHTML = (mode !== "text" ? `<button id="bMic"></button>` : "")
      + (role === "host" && mode === "video" ? `<button id="bCam">📷 Camera</button><button id="bShare">🖥 Share screen</button>` : "")
      + (role === "student" ? `<button id="bHand">✋ Raise hand</button>` : "")
      + `<button id="bLeave">Leave</button>` + (role === "host" ? `<button id="bEnd" class="danger">End class for everyone</button>` : "");
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on("#bMic", () => setMic(local.audio ? !local.audio.enabled : true));
    on("#bCam", () => { if (!local.video) return notice("No camera available."); local.video.enabled = !local.video.enabled; updateBar(); });
    on("#bShare", toggleShare);
    on("#bHand", () => { state.hand = !state.hand; updateBar(); pushState(); });
    on("#bLeave", () => { if (confirm("Leave this class?")) { closed = true; es && es.close(); location.href = role === "host" ? "tutor.html" : "student.html"; } });
    on("#bEnd", () => { if (confirm("End this class for everyone?")) send("end"); });
    updateBar();
  }
  function updateBar() {
    const mic = $("#bMic");
    if (mic) {
      const live = local.audio && local.audio.enabled;
      mic.className = live ? "on" : "off";
      mic.disabled = !local.audio || (role === "student" && state.hostMuted);
      mic.textContent = !local.audio ? "🎙 No microphone" : state.hostMuted && role === "student" ? "🔇 Muted by lecturer" : live ? "🎙 Mute me" : "🔇 Unmute me";
    }
    const cam = $("#bCam"); if (cam) { cam.className = local.video && local.video.enabled ? "on" : "off"; cam.textContent = local.video && local.video.enabled ? "📷 Camera on" : "📷 Camera off"; }
    const sh = $("#bShare"); if (sh) { sh.className = local.screen ? "on" : ""; sh.textContent = local.screen ? "🖥 Stop sharing" : "🖥 Share screen"; }
    const hd = $("#bHand"); if (hd) { hd.className = state.hand ? "on" : ""; hd.textContent = state.hand ? "✋ Lower hand" : "✋ Raise hand"; }
    $("#hostTools").hidden = role !== "host";
  }

  // ---------------------------------------------------------------- people + chat
  function renderPeople() {
    const all = [{ ...(peers.get(pid) ? peers.get(pid).info : { id: pid, name: info.name, role, muted: state.muted, hostMuted: state.hostMuted, hand: state.hand }), id: pid, me: true }, ...[...peers.values()].map((p) => p.info)];
    const sorted = all.filter((p) => p.id).sort((a, b) => (a.role === "host" ? -1 : b.role === "host" ? 1 : a.name.localeCompare(b.name)));
    $("#count").textContent = sorted.length;
    $("#people").innerHTML = sorted.map((p) => {
      const ico = p.role === "host" ? "" : p.hostMuted ? "🔇" : p.muted ? "🔈" : "🎙";
      const ctl = role === "host" && p.role === "student"
        ? `<button data-a="${p.hostMuted ? "allow" : "mute"}" data-id="${p.id}">${p.hostMuted ? "Allow mic" : "Mute"}</button><button data-a="kick" data-id="${p.id}">Remove</button>` : "";
      return `<li><span class="nm">${esc(p.name)}${p.me ? " (you)" : ""}</span><span class="role ${p.role}">${p.role === "host" ? "Lecturer" : "Student"}</span>${p.hand ? "✋" : ""}<span>${ico}</span>${ctl}</li>`;
    }).join("");
    if (mode === "audio" || mode === "text") { const h = sorted.find((p) => p.role === "host"); if (h) $("#hostName").textContent = h.name; }
  }
  $("#people").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const a = b.dataset.a, id = b.dataset.id;
    if (a === "mute") send("mute", id); else if (a === "allow") send("unmute_ok", id); else if (a === "kick" && confirm("Remove this student from the class?")) send("kick", id);
  });
  $("#muteAll").onclick = () => send("mute_all");
  $("#allowAll").onclick = () => send("unmute_ok", "all");
  $$(".cr-tabs button").forEach((b) => b.addEventListener("click", () => {
    $$(".cr-tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("#chatPanel").hidden = b.dataset.tab !== "chat"; $("#peoplePanel").hidden = b.dataset.tab !== "people";
  }));
  function addMsg(m) {
    const box = $("#msgs"), d = document.createElement("div");
    d.className = "cr-msg " + (m.role === "host" ? "host" : "");
    d.innerHTML = `<b>${esc(m.name)}</b><small>${new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small><br>${esc(m.text)}`;
    box.appendChild(d); box.scrollTop = box.scrollHeight;
  }
  function sys(t) { const box = $("#msgs"), d = document.createElement("div"); d.className = "cr-msg sys"; d.textContent = t; box.appendChild(d); box.scrollTop = box.scrollHeight; }
  $("#chatForm").addEventListener("submit", (e) => { e.preventDefault(); const i = $("#chatInput"), t = i.value.trim(); if (!t) return; i.value = ""; send("chat", null, null, { text: t }); });

  // ---------------------------------------------------------------- timer + finish
  function tick() {
    const left = expiresAt - Date.now(), el = $("#timer");
    if (left <= 0) { el.textContent = "Link expired"; return; }
    const h = Math.floor(left / 3600000), m = Math.floor(left / 60000) % 60, s = Math.floor(left / 1000) % 60;
    el.textContent = `Link expires in ${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    el.classList.toggle("low", left < 10 * 60000);
  }
  function finish(msg) {
    closed = true; try { es && es.close(); } catch (e) { /* closed */ }
    peers.forEach((p) => { try { p.pc && p.pc.close(); } catch (e) { /* closed */ } });
    if (local.stream) local.stream.getTracks().forEach((t) => t.stop());
    if (local.screen) local.screen.stop();
    $("#endedMsg").textContent = msg; $("#endedBack").href = role === "host" ? "tutor.html" : "student.html";
    $("#ended").hidden = false;
  }
  window.__cr = { peers, local, state, get role() { return role; }, get pid() { return pid; }, get secret() { return secret; } };   // handy for testing/debugging
  init();
})();
