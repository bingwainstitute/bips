/* BIPS tutor portal */
(async () => {
  await pageInit("tutor-login.html");
  const api = async (path, body) => {
    const r = await fetch(path, { method: body ? "POST" : "GET", credentials: "same-origin", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { location.replace("tutor-login.html"); throw new Error("login"); }
    if (!r.ok) throw new Error(d.error || "Something went wrong");
    return d;
  };
  const alertBox = (id, msg, ok) => { $(id).innerHTML = msg ? `<div class="alert ${ok ? "alert-ok" : "alert-err"}">${esc(msg)}</div>` : ""; };
  let me;
  try { me = await api("/api/tutor/me"); } catch (e) { return; }
  $("#hello").textContent = "Welcome, " + me.name;
  if (!me.courses.length) { $("#box").innerHTML = `<div class="alert alert-info">No classes have been assigned to you yet. Please ask the administrator to assign your courses.</div>`; return; }

  $("#box").innerHTML = `
    ${me.password_changed ? "" : `<div class="alert alert-err" id="pwWarn" style="margin-bottom:18px"><b>Please change your password.</b> You are using the temporary password the administrator gave you. Change it at the bottom of this page.</div>`}
    <div class="form-card" style="margin-bottom:22px">
      <div class="fld" style="margin:0"><label>Select class</label>
        <select id="cls">${me.courses.map((c) => `<option value="${c.id}">${esc(c.name)} (${c.students} student${c.students === 1 ? "" : "s"})</option>`).join("")}</select></div>
      <details style="margin-top:12px" id="stuBox"><summary style="cursor:pointer;font-weight:700;color:var(--navy)">Show students in this class</summary><div id="stuList" class="muted" style="margin-top:8px">Loading…</div></details>
    </div>

    <div class="grid g2" style="gap:22px;align-items:start">
      <div class="form-card"><h3 style="margin-top:0">📣 Send announcement to this class</h3>
        <div id="annAlert"></div>
        <form id="annForm" novalidate>
          <div class="fld"><label>Title</label><input id="annTitle" maxlength="120" required></div>
          <div class="fld"><label>Message</label><textarea id="annBody" maxlength="2000" rows="4"></textarea></div>
          <button class="btn btn-navy" id="annBtn">Send to students</button>
        </form></div>

      <div class="form-card"><h3 style="margin-top:0">🎥 Start an online class</h3>
        <div id="roomAlert"></div>
        <form id="roomForm" novalidate>
          <div class="fld"><label>Class title</label><input id="rTitle" maxlength="100" placeholder="e.g. Marketing basics, lesson 3"></div>
          <div class="fld"><label>Type</label>
            <label class="check"><input type="radio" name="mode" value="video" checked><span>🎥 Video + audio + chat</span></label>
            <label class="check"><input type="radio" name="mode" value="audio"><span>🎙 Audio + chat</span></label>
            <label class="check"><input type="radio" name="mode" value="text"><span>💬 Text chat only</span></label></div>
          <button class="btn btn-gold" id="rBtn">Create class link</button>
          <p class="muted" style="font-size:.85rem;margin:10px 0 0">The link is valid for <b>3 hours</b> and then expires. Students log in to the Student Portal to join.</p>
        </form></div>
    </div>

    <div class="form-card" style="margin-top:22px"><h3 style="margin-top:0">Active class links</h3><div id="rooms" class="muted">Loading…</div></div>
    <div class="form-card" style="margin-top:22px"><h3 style="margin-top:0">My recent announcements</h3><div id="anns" class="muted">Loading…</div></div>

    <div class="form-card" style="margin-top:22px"><h3 style="margin-top:0">Change password</h3>
      <div id="pwAlert"></div>
      <form id="pwForm" novalidate>
        <div class="fld"><label>Current password</label><input type="password" id="cur" autocomplete="current-password"></div>
        <div class="fld"><label>New password <span class="hint">(min. 8 characters)</span></label><input type="password" id="nw" autocomplete="new-password"></div>
        <div class="fld"><label>Confirm new password</label><input type="password" id="nw2" autocomplete="new-password"></div>
        <button class="btn btn-navy" id="pwBtn">Update password</button></form></div>
    <div style="margin-top:22px;text-align:right"><button class="btn btn-outline" id="out">Log out</button></div>`;

  const cid = () => $("#cls").value;
  const mmss = (iso) => { const l = Date.parse(iso) - Date.now(); if (l <= 0) return "expired"; return Math.floor(l / 3600000) + "h " + String(Math.floor(l / 60000) % 60).padStart(2, "0") + "m left"; };

  async function loadStudents() {
    $("#stuList").textContent = "Loading…";
    try { const d = await api("/api/tutor/students?course_id=" + cid());
      $("#stuList").innerHTML = d.students.length ? `<table class="t"><thead><tr><th>Name</th><th>Reg. no.</th><th>Mode</th></tr></thead><tbody>${d.students.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.reg_no)}</td><td>${esc(s.study_mode || "")}</td></tr>`).join("")}</tbody></table>` : "No admitted students in this class yet.";
    } catch (e) { $("#stuList").textContent = e.message; }
  }
  async function loadRooms() {
    try {
      const d = await api("/api/tutor/rooms");
      $("#rooms").innerHTML = d.rooms.length ? d.rooms.map((r) => `
        <div style="border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:10px">
          <b>${esc(r.title)}</b> <span class="badge">${esc(r.mode)}</span> <span class="muted">· ${esc(r.course)} · ${mmss(r.expires_at)}</span>
          <div style="display:flex;gap:6px;margin:8px 0;flex-wrap:wrap"><input readonly value="${esc(r.url)}" style="flex:1;min-width:220px" onclick="this.select()">
            <button class="btn btn-outline btn-sm" data-copy="${esc(r.url)}">Copy link</button></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap"><a class="btn btn-gold btn-sm" href="classroom.html?room=${r.id}">Open classroom</a>
            <button class="btn btn-navy btn-sm" data-share="${r.id}" data-course="${r.course_id}" data-title="${esc(r.title)}">Send link to students</button>
            <button class="btn btn-danger btn-sm" data-end="${r.id}">End link</button></div></div>`).join("") : "No active class links.";
    } catch (e) { $("#rooms").textContent = e.message; }
  }
  async function loadAnns() {
    try { const d = await api("/api/tutor/announcements");
      $("#anns").innerHTML = d.items.length ? d.items.map((a) => `<div style="border-bottom:1px solid var(--line);padding:8px 0"><b>${esc(a.title)}</b> <span class="muted">· ${esc(a.course)} · ${fmtDate(a.created_at)}</span>${a.body ? `<div>${esc(a.body)}</div>` : ""}${a.link ? `<div><a href="${esc(a.link)}">${esc(a.link)}</a></div>` : ""}</div>`).join("") : "Nothing sent yet.";
    } catch (e) { $("#anns").textContent = e.message; }
  }
  $("#cls").onchange = () => { if ($("#stuBox").open) loadStudents(); };
  $("#stuBox").addEventListener("toggle", () => { if ($("#stuBox").open) loadStudents(); });

  $("#annForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const b = $("#annBtn"); b.disabled = true;
    try { await api("/api/tutor/announce", { course_id: cid(), title: $("#annTitle").value, body: $("#annBody").value });
      alertBox("#annAlert", "Announcement sent to the class.", true); $("#annForm").reset(); loadAnns();
    } catch (err) { alertBox("#annAlert", err.message); }
    b.disabled = false;
  });
  $("#roomForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const b = $("#rBtn"); b.disabled = true;
    try { const d = await api("/api/tutor/room", { course_id: cid(), mode: $("input[name=mode]:checked").value, title: $("#rTitle").value });
      alertBox("#roomAlert", "Class link created. Copy it or send it to the students below.", true); $("#rTitle").value = ""; loadRooms();
    } catch (err) { alertBox("#roomAlert", err.message); }
    b.disabled = false;
  });
  $("#rooms").addEventListener("click", async (e) => {
    const cp = e.target.closest("[data-copy]"), sh = e.target.closest("[data-share]"), en = e.target.closest("[data-end]");
    if (cp) { try { await navigator.clipboard.writeText(cp.dataset.copy); cp.textContent = "Copied ✓"; } catch (x) { cp.closest("div").querySelector("input").select(); } }
    if (sh) { sh.disabled = true;
      try { await api("/api/tutor/announce", { course_id: sh.dataset.course, title: "Online class: " + sh.dataset.title, body: "Your lecturer has started an online class. Log in and tap the link to join. The link is valid for 3 hours.", link: "/classroom.html?room=" + sh.dataset.share }); sh.textContent = "Sent ✓"; loadAnns(); }
      catch (err) { alertBox("#roomAlert", err.message); sh.disabled = false; } }
    if (en && confirm("End this class link now? Everyone in the class will be disconnected.")) { try { await api("/api/tutor/room/end", { room_id: en.dataset.end }); loadRooms(); } catch (err) { alertBox("#roomAlert", err.message); } }
  });
  $("#pwForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const cur = $("#cur").value, nw = $("#nw").value;
    if (nw.length < 8) return alertBox("#pwAlert", "New password must be at least 8 characters.");
    if (nw !== $("#nw2").value) return alertBox("#pwAlert", "The two new passwords do not match.");
    try { await api("/api/tutor/password", { current: cur, new: nw }); alertBox("#pwAlert", "Password updated.", true); $("#pwForm").reset(); const w = $("#pwWarn"); if (w) w.remove(); }
    catch (err) { alertBox("#pwAlert", err.message); }
  });
  $("#out").onclick = async () => { try { await fetch("/api/tutor/logout", { method: "POST", credentials: "same-origin" }); } catch (e) {} location.href = "tutor-login.html"; };
  loadRooms(); loadAnns(); setInterval(loadRooms, 60000);
})();
