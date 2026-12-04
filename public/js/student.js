/* BIPS student portal */
(async () => {
  await pageInit("student-login.html");
  const get = async (path) => {
    const r = await fetch(path, { credentials: "same-origin" });
    if (r.status === 401) { location.replace("student-login.html"); throw new Error("login"); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "Could not load your details.");
    return d;
  };
  let d, dash;
  try { [d, dash] = await Promise.all([get("/api/student/me"), get("/api/student/dashboard")]); }
  catch (e) { if (e.message !== "login") $("#box").innerHTML = `<div class="alert alert-err">${esc(e.message)}</div>`; return; }

  $("#hello").textContent = "Welcome, " + d.full_name;
  const c = d.course || {};
  const kv = (k, v) => v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : "";
  const fee = c.fee != null && c.fee !== "" ? "KES " + Number(c.fee).toLocaleString("en-KE") : "";
  const isNew = (iso) => Date.now() - Date.parse(iso) < 7 * 86400000;
  const fileList = (items, empty) => items.length ? items.map((f, i) => `
    <div class="frow"><div><b>${esc(f.title)}</b> ${i === 0 && isNew(f.created_at) ? `<span class="badge st-Approved">New</span>` : ""}
      <div class="muted" style="font-size:.85rem">Updated ${fmtDate(f.created_at)}${f.note ? " · " + esc(f.note) : ""}</div></div>
      <a class="btn btn-gold btn-sm" href="/api/student/file/${f.id}">⬇ Download</a></div>`).join("") : `<p class="muted" style="margin:0">${empty}</p>`;
  const left = (iso) => { const l = Date.parse(iso) - Date.now(); return Math.max(0, Math.floor(l / 60000)); };

  const card = (icon, title, body, id) => `<div class="statuscard" ${id ? `id="${id}"` : ""} style="margin-top:22px"><h3 style="margin-top:0">${icon} ${title}</h3>${body}</div>`;

  const liveHtml = (dash) => dash.live.length ? card("🔴", "Live classes now", dash.live.map((r) => `
    <div class="frow"><div><b>${esc(r.title)}</b> <span class="badge">${esc(r.mode)}</span><div class="muted" style="font-size:.85rem">${esc(r.tutor)} · link closes in ${Math.floor(left(r.expires_at) / 60)}h ${left(r.expires_at) % 60}m</div></div>
      <a class="btn btn-gold btn-sm" href="classroom.html?room=${r.id}">Join class</a></div>`).join("")) : "";

  const annHtml = (dash) => card("📣", "Announcements", dash.announcements.length ? dash.announcements.map((a) => `
    <div class="frow" style="align-items:flex-start"><div><b>${esc(a.title)}</b> <span class="badge">${a.author_type === "admin" ? "Admin" : "Tutor"}</span>
      <div class="muted" style="font-size:.82rem">${esc(a.author_name)} · ${fmtDate(a.created_at)}</div>
      ${a.body ? `<div style="white-space:pre-line;margin-top:4px">${esc(a.body)}</div>` : ""}</div>
      ${a.link ? `<a class="btn btn-gold btn-sm" href="${esc(a.link)}">${/classroom\.html/.test(a.link) ? "Join class" : "Open link"}</a>` : ""}</div>`).join("") : `<p class="muted" style="margin:0">No announcements yet.</p>`);

  const transcripts = card("🎓", "My transcript", dash.transcripts.length ? dash.transcripts.map((t) => t.unlocked ? `
    <div class="frow"><div><b>${esc(t.title)}</b> <span class="badge st-Approved">Ready</span><div class="muted" style="font-size:.85rem">${esc(t.period)} · sent ${fmtDate(t.created_at)}</div></div>
      <a class="btn btn-gold btn-sm" href="/api/student/file/${t.id}">⬇ Download transcript</a></div>` : `
    <div class="frow"><div><b>${esc(t.title)}</b> <span class="badge st-Pending">Locked</span><div class="muted" style="font-size:.85rem">${esc(t.period)} · Rate your tutors to unlock the download.</div></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-sm" disabled style="opacity:.55;cursor:not-allowed">🔒 Download transcript</button><button class="btn btn-navy btn-sm" data-rate="${esc(t.period)}">Rate my tutors</button></div></div>`).join("")
    : `<p class="muted" style="margin:0">Your transcript will appear here when the school sends it after the end-of-course exams.</p>`, "trBox");

  $("#box").innerHTML = `
    ${d.password_changed ? "" : `<div class="alert alert-err" id="pwWarn" style="margin-bottom:18px"><b>Please change your password.</b> You are still using your ID/passport number as your password. Set a new one at the bottom of this page.</div>`}
    <div class="form-card" style="text-align:center">
      <div class="muted" style="font-size:.85rem;text-transform:uppercase;letter-spacing:.08em">Registration number</div>
      <div style="font-size:2rem;font-weight:800;color:var(--navy);letter-spacing:1px">${esc(d.reg_no)}</div>
      <span class="badge st-Approved">Admitted</span>
    </div>
    <div id="liveBox">${liveHtml(dash)}</div>
    <div id="annBox">${annHtml(dash)}</div>
    ${card("🗓", "Timetable", fileList(dash.timetable, "No timetable has been posted yet."))}
    ${card("💰", "Fee structure", `${fee ? `<p style="margin:0 0 8px">Your course fee: <b>${fee}</b></p>` : ""}${fileList(dash.fees, "The fee structure has not been posted yet.")}`)}
    ${dash.documents.length ? card("📁", "Documents from the school", fileList(dash.documents, "")) : ""}
    ${transcripts}
    <div class="grid g2" style="gap:22px;align-items:start;margin-top:22px">
      <div class="statuscard"><h3 style="margin-top:0">My course</h3><dl>
        ${kv("Course", c.name || d.course_name)}${kv("Department", c.department)}${kv("Level", c.level)}${kv("Duration", c.duration)}${kv("Study mode", d.study_mode)}${kv("Course fee", fee)}
      </dl></div>
      <div class="statuscard"><h3 style="margin-top:0">My details</h3><dl>
        ${kv("Full name", d.full_name)}${kv("Email", d.email)}${kv("Phone", d.phone)}${kv("Application ref.", d.reference_number)}${kv("Admitted on", d.admitted_on ? fmtDate(d.admitted_on) : "")}
      </dl></div>
    </div>
    <div class="form-card" style="margin-top:22px" id="pwCard">
      <h3 style="margin-top:0">Change password</h3>
      <div id="pwAlert"></div>
      <form id="pwForm" novalidate>
        <div class="fld"><label>Current password</label><input type="password" id="cur" autocomplete="current-password" required></div>
        <div class="fld"><label>New password <span class="hint">(min. 8 characters)</span></label><input type="password" id="nw" autocomplete="new-password" minlength="8" required></div>
        <div class="fld"><label>Confirm new password</label><input type="password" id="nw2" autocomplete="new-password" required></div>
        <button class="btn btn-navy" id="pwBtn" type="submit">Update password</button>
      </form>
    </div>
    <div style="margin-top:22px;text-align:right"><button class="btn btn-outline" id="out">Log out</button></div>`;

  // ---------------- tutor appraisal (unlocks the transcript) ----------------
  $("#box").addEventListener("click", (e) => {
    const b = e.target.closest("[data-rate]"); if (!b) return;
    const need = dash.appraisals.find((a) => a.period === b.dataset.rate); if (!need) return;
    const old = $("#apprBox"); if (old) old.remove();
    const labels = ["1 – Lowest", "2", "3", "4", "5 – Highest"];
    const box = document.createElement("div");
    box.id = "apprBox"; box.className = "form-card"; box.style.marginTop = "14px";
    box.innerHTML = `<h4 style="margin-top:0">Tutor appraisal – ${esc(need.period)}</h4>
      <p class="muted" style="margin:0 0 12px">Please rate each tutor from <b>1 (lowest)</b> to <b>5 (highest)</b>. Your ratings go to the school administration. After you submit, your transcript download unlocks.</p>
      <div id="apprAlert"></div>
      <form id="apprForm" novalidate>
        ${need.tutors.map((t) => `<div class="fld" data-tutor="${t.id}"><label><b>${esc(t.name)}</b></label>
          <div class="rate">${[1, 2, 3, 4, 5].map((n) => `<label><input type="checkbox" data-v="${n}"><span>${labels[n - 1]}</span></label>`).join("")}</div>
          <input type="text" maxlength="500" placeholder="Optional comment about ${esc(t.name)}" style="margin-top:8px"></div>`).join("")}
        <button class="btn btn-navy" id="apprBtn" type="submit">Submit appraisal</button></form>`;
    b.closest(".frow").after(box);
    box.addEventListener("change", (ev) => {      // behave like "pick one": ticking one box clears the others
      const cb = ev.target.closest("input[type=checkbox]"); if (!cb) return;
      cb.closest(".rate").querySelectorAll("input").forEach((x) => { if (x !== cb) x.checked = false; });
      cb.closest(".rate").querySelectorAll("label").forEach((l) => l.classList.toggle("on", l.querySelector("input").checked));
    });
    $("#apprForm").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const ratings = [];
      for (const row of box.querySelectorAll("[data-tutor]")) {
        const on = row.querySelector("input[type=checkbox]:checked");
        if (!on) { $("#apprAlert").innerHTML = `<div class="alert alert-err">Please rate ${esc(row.querySelector("b").textContent)} (tick a number from 1 to 5).</div>`; return; }
        ratings.push({ tutor_id: row.dataset.tutor, rating: Number(on.dataset.v), comment: row.querySelector("input[type=text]").value });
      }
      const btn = $("#apprBtn"); btn.disabled = true; btn.textContent = "Submitting…";
      try {
        const r = await fetch("/api/student/appraisal", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ period: need.period, ratings }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || "Could not submit.");
        location.reload();
      } catch (err) { $("#apprAlert").innerHTML = `<div class="alert alert-err">${esc(err.message)}</div>`; btn.disabled = false; btn.textContent = "Submit appraisal"; }
    });
    box.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  $("#pwForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const cur = $("#cur").value, nw = $("#nw").value, nw2 = $("#nw2").value, al = $("#pwAlert");
    if (nw.length < 8) { al.innerHTML = `<div class="alert alert-err">New password must be at least 8 characters.</div>`; return; }
    if (nw !== nw2) { al.innerHTML = `<div class="alert alert-err">The two new passwords do not match.</div>`; return; }
    const b = $("#pwBtn"); b.disabled = true; b.textContent = "Saving…";
    try {
      const r = await fetch("/api/student/password", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ current: cur, new: nw }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { al.innerHTML = `<div class="alert alert-ok">Password updated.</div>`; $("#pwForm").reset(); const w = $("#pwWarn"); if (w) w.remove(); }
      else al.innerHTML = `<div class="alert alert-err">${esc(j.error || "Could not update password.")}</div>`;
    } catch (err) { al.innerHTML = `<div class="alert alert-err">Could not reach the server.</div>`; }
    b.disabled = false; b.textContent = "Update password";
  });
  setInterval(async () => {   // new announcements and live classes appear without reloading
    try { const fresh = await get("/api/student/dashboard"); $("#liveBox").innerHTML = liveHtml(fresh); $("#annBox").innerHTML = annHtml(fresh); } catch (e) { /* ignore */ }
  }, 30000);
  $("#out").onclick = async () => { try { await fetch("/api/student/logout", { method: "POST", credentials: "same-origin" }); } catch (e) {} location.href = "student-login.html"; };
})();
