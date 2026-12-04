/* BIPS admin dashboard logic */
(() => {
  const PAGE = 15;
  const STATUSES = ["Pending", "Under Review", "Approved", "Rejected"];
  const DOC_LABEL = { id_copy: "ID / Passport copy", certificates: "Certificates / results slip", passport_photo: "Passport photo" };
  const S = { user: null, role: null, name: "", view: "dashboard", F: { search: "", status: "", course: "", from: "", to: "", page: 0 }, courses: [], depts: [] };
  const isSuper = () => S.role === "super_admin";
  const view = () => $("#view");

  // ---------- modal helpers ----------
  function openModal(html, wide) {
    const m = document.createElement("div");
    m.className = "modal-back";
    m.innerHTML = `<div class="modal ${wide ? "wide" : ""}">${html}</div>`;
    m.addEventListener("mousedown", (e) => { if (e.target === m) m.remove(); });
    m.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) m.remove(); });
    document.body.appendChild(m);
    return m;
  }
  function fieldHTML(f, v) {
    const val = v ?? f.default ?? "";
    const req = f.required ? `<span class="req">*</span>` : "";
    let input = "";
    if (f.type === "textarea") input = `<textarea name="${f.key}" ${f.required ? "required" : ""}>${esc(val)}</textarea>`;
    else if (f.type === "select") input = `<select name="${f.key}" ${f.required ? "required" : ""}>${f.options.map((o) => { const [ov, ol] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(ov)}" ${String(ov) === String(val) ? "selected" : ""}>${esc(ol)}</option>`; }).join("")}</select>`;
    else if (f.type === "checkbox") return `<div class="fld"><label class="check"><input type="checkbox" name="${f.key}" ${v ?? f.default ? "checked" : ""}><span>${esc(f.label)}</span></label></div>`;
    else if (f.type === "file") input = `<input type="file" name="${f.key}" accept="${f.accept || ""}">${val ? `<span class="hint">Current: <a href="${esc(val)}" target="_blank" rel="noopener">view image</a></span>` : ""}`;
    else input = `<input type="${f.type || "text"}" name="${f.key}" value="${esc(val)}" ${f.required ? "required" : ""} ${f.step ? `step="${f.step}"` : ""} ${f.type === "number" ? 'min="0"' : ""}>`;
    return `<div class="fld"><label>${esc(f.label)} ${req}</label>${input}${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ""}</div>`;
  }
  function formModal({ title, fields, values = {}, submitLabel = "Save", onSubmit }) {
    const m = openModal(`<div class="modal-head"><h3>${esc(title)}</h3><button class="x" data-close>&times;</button></div>
      <form class="modal-body" novalidate><div class="alert alert-err" style="display:none" id="fmErr"></div>${fields.map((f) => fieldHTML(f, values[f.key])).join("")}
      <div class="modal-foot"><button type="button" class="btn btn-outline" data-close>Cancel</button><button class="btn btn-navy">${esc(submitLabel)}</button></div></form>`);
    const form = $("form", m);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const out = {};
      for (const f of fields) {
        const el = form.elements[f.key];
        if (f.type === "checkbox") out[f.key] = el.checked;
        else if (f.type === "file") out[f.key] = el.files[0] || null;
        else if (f.type === "number") out[f.key] = el.value === "" ? null : Number(el.value);
        else out[f.key] = el.value.trim();
        if (f.required && (out[f.key] === "" || out[f.key] === null)) { showErr(f.label + " is required."); return; }
      }
      const btn = $(".btn-navy", form); btn.disabled = true; const t = btn.textContent; btn.textContent = "Saving…";
      try { await onSubmit(out); m.remove(); }
      catch (err) { showErr(err.message || String(err)); btn.disabled = false; btn.textContent = t; }
    });
    const showErr = (t) => { const b = $("#fmErr", m); b.textContent = t; b.style.display = "block"; };
    return m;
  }
  const confirmBox = (msg) => window.confirm(msg);
  const errToast = (e) => toast(e.message || String(e), "err");

  // ---------- auth ----------
  async function verifyAdmin(session) {
    const { data, error } = await sb.from("admin_users").select("role,full_name").eq("user_id", session.user.id).maybeSingle();
    if (error || !data) return false;
    S.user = session.user; S.role = data.role; S.name = data.full_name || session.user.email;
    return true;
  }
  async function boot() {
    if (!CONFIGURED) {
      $("#loginView").style.display = "grid";
      $("#loginAlert").innerHTML = `<div class="alert alert-err">Set SUPABASE_URL and SUPABASE_ANON_KEY on the server first.</div>`; return;
    }
    const { data: { session } } = await sb.auth.getSession();
    if (session && (await verifyAdmin(session))) return startApp();
    if (session) { await sb.auth.signOut(); }
    $("#loginView").style.display = "grid"; $("#appView").style.display = "none";
  }
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#lEmail").value.trim(), password = $("#lPass").value;
    if (!email || !password) { $("#loginAlert").innerHTML = `<div class="alert alert-err">Enter your email and password.</div>`; return; }
    const btn = $("#lBtn"); btn.disabled = true; btn.textContent = "Signing in…";
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    btn.disabled = false; btn.textContent = "Sign in";
    if (error) { $("#loginAlert").innerHTML = `<div class="alert alert-err">${esc(error.message)}</div>`; return; }
    if (!(await verifyAdmin(data.session))) {
      await sb.auth.signOut();
      $("#loginAlert").innerHTML = `<div class="alert alert-err">This account does not have admin access.</div>`; return;
    }
    $("#loginAlert").innerHTML = ""; $("#lPass").value = ""; startApp();
  });
  $("#logoutBtn").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });

  // ---------- shell ----------
  let channel = null;
  function startApp() {
    $("#loginView").style.display = "none"; $("#appView").style.display = "block";
    $("#meEmail").textContent = S.user.email;
    $("#meRole").textContent = isSuper() ? "Super Admin" : "Admissions Officer";
    const items = [["dashboard", "📊", "Dashboard"], ["applications", "📝", "Applications"], ["courses", "🎓", "Courses"], ["departments", "🏛", "Departments"],
      ["announcements", "📣", "Announcements"], ["tutors", "📚", "Tutors"], ["files", "📤", "Student Files"], ["appraisals", "⭐", "Tutor Appraisals"], ["messages", "✉", "Messages"], ["settings", "⚙", "Settings & Contacts"]];
    if (isSuper()) items.push(["admins", "👥", "Admin Users"]);
    $("#nav").innerHTML = items.map(([k, i, l]) => `<a data-v="${k}"><span>${i}</span>${l}<span class="n" id="n-${k}"></span></a>`).join("");
    $("#nav").addEventListener("click", (e) => { const a = e.target.closest("a[data-v]"); if (a) { location.hash = a.dataset.v; $("#side").classList.remove("open"); } });
    window.addEventListener("hashchange", route);
    // realtime: new applications appear immediately
    channel = sb.channel("apps-live").on("postgres_changes", { event: "*", schema: "public", table: "applications" }, (p) => {
      if (p.eventType === "INSERT") toast("New application: " + (p.new.full_name || "") + " – " + (p.new.reference_number || ""), "ok");
      if (!$(".modal-back") && ["dashboard", "applications"].includes(S.view)) route(true);
      badges();
    }).subscribe();
    route(); badges();
  }
  async function badges() {
    const [{ count: p }, { count: m }] = await Promise.all([
      sb.from("applications").select("*", { count: "exact", head: true }).eq("status", "Pending"),
      sb.from("contact_messages").select("*", { count: "exact", head: true }).eq("is_read", false),
    ]);
    const set = (id, n) => { const el = $("#" + id); if (el) { el.textContent = n; el.style.display = n ? "inline" : "none"; } };
    set("n-applications", p || 0); set("n-messages", m || 0);
  }
  async function loadRefs() {
    const [{ data: c }, { data: d }] = await Promise.all([
      sb.from("courses").select("id,name,department_id").order("name"),
      sb.from("departments").select("id,name,slug").order("sort_order"),
    ]);
    S.courses = c || []; S.depts = d || [];
  }
  async function route(silent) {
    const v = (location.hash || "#dashboard").slice(1);
    const views = { dashboard, applications, courses, departments, announcements, tutors, files, appraisals, messages, settings, admins };
    S.view = views[v] && !(v === "admins" && !isSuper()) ? v : "dashboard";
    $$("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.v === S.view));
    if (!silent) view().innerHTML = loadingHTML();
    try { await loadRefs(); await views[S.view](); } catch (e) { view().innerHTML = `<div class="alert alert-err">${esc(e.message || e)}</div>`; }
  }
  const head = (t, right = "") => `<div class="topline"><h1>${t}</h1><div>${right}</div></div>`;
  const stBadge = (s) => `<span class="badge st-${esc(s)}">${esc(s)}</span>`;

  // ---------- dashboard ----------
  async function dashboard() {
    const cnt = (st) => { let q = sb.from("applications").select("*", { count: "exact", head: true }); if (st) q = q.eq("status", st); return q; };
    const [t, p, r, a, x, { data: recent }, { data: all }] = await Promise.all([
      cnt(), cnt("Pending"), cnt("Under Review"), cnt("Approved"), cnt("Rejected"),
      sb.from("applications").select("id,reference_number,full_name,course_name,status,created_at").order("created_at", { ascending: false }).limit(8),
      sb.from("applications").select("course_name").limit(5000),
    ]);
    const per = {}; (all || []).forEach((r) => { const k = r.course_name || "(deleted course)"; per[k] = (per[k] || 0) + 1; });
    const rows = Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 10), max = rows[0]?.[1] || 1;
    view().innerHTML = head("Dashboard", `<a class="btn btn-gold btn-sm" href="#applications">View all applications</a>`) + `
      <div class="stats">
        <div class="stat" data-st=""><b>${t.count ?? 0}</b><span>Total applicants</span></div>
        <div class="stat pending" data-st="Pending"><b>${p.count ?? 0}</b><span>Pending</span></div>
        <div class="stat review" data-st="Under Review"><b>${r.count ?? 0}</b><span>Under review</span></div>
        <div class="stat ok" data-st="Approved"><b>${a.count ?? 0}</b><span>Approved</span></div>
        <div class="stat bad" data-st="Rejected"><b>${x.count ?? 0}</b><span>Rejected</span></div>
      </div>
      <div class="two">
        <div class="panel"><h3>Applications per course (top 10)</h3>
          ${rows.map(([n, c]) => `<div class="hbar"><span title="${esc(n)}" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(n)}</span><div class="tr"><i style="width:${(c / max) * 100}%"></i></div><b>${c}</b></div>`).join("") || `<div class="empty">No applications yet.</div>`}</div>
        <div class="panel"><h3>Recent applications</h3>
          ${(recent || []).map((a) => `<div class="doc clk" data-open="${a.id}" style="cursor:pointer"><div><b>${esc(a.full_name)}</b><br><small class="muted">${esc(a.course_name || "")} · ${esc(a.reference_number)}</small></div>${stBadge(a.status)}</div>`).join("") || `<div class="empty">Nothing yet.</div>`}</div>
      </div>`;
    $$(".stat", view()).forEach((s) => s.onclick = () => { S.F = { ...S.F, status: s.dataset.st, page: 0 }; location.hash = "applications"; });
    $$("[data-open]", view()).forEach((s) => s.onclick = () => openApp(s.dataset.open));
  }

  // ---------- applications ----------
  function appQuery(sel = "*", opts) {
    const F = S.F;
    let q = sb.from("applications").select(sel, opts).order("created_at", { ascending: false });
    if (F.status) q = q.eq("status", F.status);
    if (F.course) q = q.eq("course_id", F.course);
    if (F.from) q = q.gte("created_at", F.from);
    if (F.to) q = q.lte("created_at", F.to + "T23:59:59");
    const s = F.search.replace(/[%,()*\\]/g, " ").trim();
    if (s) q = q.or(`full_name.ilike.%${s}%,reference_number.ilike.%${s}%,course_name.ilike.%${s}%,email.ilike.%${s}%,phone.ilike.%${s}%`);
    return q;
  }
  async function applications() {
    const F = S.F;
    view().innerHTML = head("Applications", `<button class="btn btn-navy btn-sm" id="exp">⬇ Export CSV / Excel</button>`) + `
      <div class="panel">
        <div class="toolbar">
          <input type="search" id="fs" placeholder="Search name, course, reference, email, phone…" value="${esc(F.search)}">
          <select id="fst"><option value="">All statuses</option>${STATUSES.map((s) => `<option ${F.status === s ? "selected" : ""}>${s}</option>`).join("")}</select>
          <select id="fc"><option value="">All courses</option>${S.courses.map((c) => `<option value="${c.id}" ${F.course === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
          <input type="date" id="ff" value="${F.from}" title="From date"><input type="date" id="ft" value="${F.to}" title="To date">
          <button class="btn btn-outline btn-sm" id="fr">Reset</button>
        </div>
        <div id="tbl">${loadingHTML()}</div>
      </div>`;
    let tm;
    $("#fs").oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => { F.search = e.target.value; F.page = 0; load(); }, 350); };
    $("#fst").onchange = (e) => { F.status = e.target.value; F.page = 0; load(); };
    $("#fc").onchange = (e) => { F.course = e.target.value; F.page = 0; load(); };
    $("#ff").onchange = (e) => { F.from = e.target.value; F.page = 0; load(); };
    $("#ft").onchange = (e) => { F.to = e.target.value; F.page = 0; load(); };
    $("#fr").onclick = () => { Object.assign(F, { search: "", status: "", course: "", from: "", to: "", page: 0 }); applications(); };
    $("#exp").onclick = exportCSV;
    load();
    async function load() {
      const from = F.page * PAGE;
      const { data, count, error } = await appQuery("*", { count: "exact" }).range(from, from + PAGE - 1);
      if (error) { $("#tbl").innerHTML = `<div class="alert alert-err">${esc(error.message)}</div>`; return; }
      const pages = Math.max(1, Math.ceil((count || 0) / PAGE));
      $("#tbl").innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>Reference</th><th>Applicant</th><th>Course</th><th>Phone</th><th>Applied</th><th>Status</th></tr></thead><tbody>
        ${(data || []).map((a) => `<tr class="clk" data-id="${a.id}"><td><b>${esc(a.reference_number)}</b></td><td>${esc(a.full_name)}<br><small class="muted">${esc(a.email)}</small></td><td>${esc(a.course_name || "")}</td><td>${esc(a.phone)}</td><td>${fmtDate(a.created_at)}</td><td>${stBadge(a.status)}</td></tr>`).join("") || `<tr><td colspan="6" class="center muted" style="padding:30px">No applications found.</td></tr>`}
        </tbody></table></div>
        <div class="pager"><span>${count || 0} application${count === 1 ? "" : "s"} · page ${F.page + 1} of ${pages}</span>
          <span><button class="btn btn-outline btn-sm" id="pp" ${F.page === 0 ? "disabled" : ""}>← Prev</button> <button class="btn btn-outline btn-sm" id="pn" ${F.page + 1 >= pages ? "disabled" : ""}>Next →</button></span></div>`;
      $$("tr[data-id]", $("#tbl")).forEach((r) => r.onclick = () => openApp(r.dataset.id));
      $("#pp").onclick = () => { F.page--; load(); }; $("#pn").onclick = () => { F.page++; load(); };
    }
  }

  async function exportCSV() {
    const btn = $("#exp"); btn.disabled = true; btn.textContent = "Exporting…";
    try {
      let rows = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await appQuery("*").range(from, from + 999);
        if (error) throw error; rows = rows.concat(data); if (data.length < 1000) break;
      }
      if (!rows.length) { toast("Nothing to export with the current filters.", "err"); return; }
      const cols = [["reference_number", "Reference"], ["created_at", "Applied on"], ["status", "Status"], ["full_name", "Full name"], ["gender", "Gender"], ["date_of_birth", "Date of birth"],
        ["email", "Email"], ["phone", "Phone"], ["nationality", "Nationality"], ["id_number", "ID/Passport"], ["county", "County"], ["address", "Address"], ["course_name", "Course"],
        ["study_mode", "Study mode"], ["highest_qualification", "Highest qualification"], ["kcse_grade", "KCSE grade"], ["previous_institution", "Previous institution"],
        ["next_of_kin_name", "Next of kin"], ["next_of_kin_phone", "Next of kin phone"], ["heard_about", "Heard about BIPS"], ["admin_comments", "Admin comments"]];
      const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
      const csv = "﻿" + [cols.map((c) => cell(c[1])).join(",")].concat(rows.map((r) => cols.map(([k]) => cell(k === "created_at" ? fmtDate(r[k], true) : r[k])).join(","))).join("\r\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      a.download = `BIPS-applicants-${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(a); a.click(); a.remove();
      toast(`Exported ${rows.length} applicant(s). Open the file in Excel.`, "ok");
    } catch (e) { errToast(e); } finally { btn.disabled = false; btn.textContent = "⬇ Export CSV / Excel"; }
  }

  async function openApp(id) {
    const m = openModal(`<div class="modal-head"><h3>Application</h3><button class="x" data-close>&times;</button></div><div class="modal-body">${loadingHTML()}</div>`, true);
    const [{ data: a, error }, { data: docs }, { data: hist }, { data: stu }] = await Promise.all([
      sb.from("applications").select("*").eq("id", id).maybeSingle(),
      sb.from("application_documents").select("*").eq("application_id", id).order("created_at"),
      sb.from("application_status_history").select("*").eq("application_id", id).order("created_at", { ascending: false }),
      sb.from("students").select("id,reg_no").eq("application_id", id).maybeSingle(),
    ]);
    if (error || !a) { $(".modal-body", m).innerHTML = `<div class="alert alert-err">${esc(error?.message || "Application not found.")}</div>`; return; }
    const { data: trs } = stu ? await sb.from("student_resources").select("*").eq("student_id", stu.id).eq("kind", "transcript").order("created_at", { ascending: false }) : { data: [] };
    let status = a.status;
    const kv = (k, v) => `<div><small>${k}</small>${esc(v || "—")}</div>`;
    $(".modal-head h3", m).textContent = a.reference_number + " · " + a.full_name;
    $(".modal-body", m).innerHTML = `
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px">${stBadge(a.status)}<span class="muted">Applied ${fmtDate(a.created_at, true)}</span></div>
      <div class="kv">${kv("Course", a.course_name)}${kv("Study mode", a.study_mode)}${kv("Full name", a.full_name)}${kv("Gender", a.gender)}
        ${kv("Date of birth", a.date_of_birth && fmtDate(a.date_of_birth))}${kv("Nationality", a.nationality)}${kv("Email", a.email)}${kv("Phone", a.phone)}
        ${kv("ID / Passport", a.id_number)}${kv("County", a.county)}${kv("Address", a.address)}${kv("Highest qualification", a.highest_qualification)}
        ${kv("KCSE grade", a.kcse_grade)}${kv("Previous institution", a.previous_institution)}${kv("Next of kin", a.next_of_kin_name)}${kv("Next of kin phone", a.next_of_kin_phone)}
        ${kv("Heard about BIPS", a.heard_about)}</div>
      <h3 style="margin-top:18px">Uploaded documents</h3>
      <div class="docs">${(docs || []).map((d) => `<div class="doc"><span>📄 <b>${esc(DOC_LABEL[d.doc_type] || d.doc_type)}</b><br><small class="muted">${esc(d.file_name || "")} ${d.file_size ? "· " + (d.file_size / 1024).toFixed(0) + " KB" : ""}</small></span>
        <span class="rowact"><button class="btn btn-outline btn-sm" data-view="${esc(d.file_path)}">View</button><button class="btn btn-navy btn-sm" data-dl="${esc(d.file_path)}" data-name="${esc(d.file_name || "document")}">Download</button></span></div>`).join("") || `<div class="muted">No documents uploaded.</div>`}</div>
      <div id="regBox">${stu?.reg_no ? `<div class="alert alert-ok" style="margin:6px 0 14px"><b>Registration number: ${esc(stu.reg_no)}</b><br><small>The student logs in to the Student Portal with this number. The first password is their ID / passport number.</small>
        <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-outline btn-sm" id="resend">Resend login email</button><button class="btn btn-outline btn-sm" id="resetpw">Reset password to ID number</button></div></div>` : ""}</div>
      ${stu ? `<div id="trBox" class="panel" style="padding:14px;margin:0 0 16px"><h3 style="margin-top:0">🎓 Transcript for this student</h3>
        ${(trs || []).map((t) => `<div class="doc"><span>📄 <b>${esc(t.period || "")}</b><br><small class="muted">${esc(t.file_name || "")} · sent ${fmtDate(t.created_at)}</small></span><span class="rowact"><button class="btn btn-outline btn-sm" data-trview="${esc(t.file_path)}">View</button><button class="btn btn-danger btn-sm" data-trdel="${t.id}" data-path="${esc(t.file_path)}">Delete</button></span></div>`).join("") || `<p class="muted" style="margin:0 0 8px">No transcript sent yet.</p>`}
        <div class="row" style="margin-top:8px"><div class="fld"><label>Exam period / label</label><input id="trPeriod" value="End of course" maxlength="80"></div>
        <div class="fld"><label>Transcript file (PDF, max 10 MB)</label><input type="file" id="trFile" accept="application/pdf,image/jpeg,image/png"></div></div>
        <button class="btn btn-navy btn-sm" id="trSend">Send transcript to student</button>
        <span class="hint">The student must rate their tutors before the download button unlocks.</span></div>` : ""}
      <h3>Decision</h3>
      <div class="statusbtns" id="sb">
        <button class="btn btn-gray" data-s="Pending">Pending</button><button class="btn btn-warn" data-s="Under Review">Under Review</button>
        <button class="btn btn-ok" data-s="Approved">Approve</button><button class="btn btn-danger" data-s="Rejected">Reject</button></div>
      <div class="fld"><label>Comments / admission instructions <span class="hint">(visible to the student)</span></label><textarea id="cmt" placeholder="e.g. Report on 6 January 2027 with original certificates and fee payment slip…">${esc(a.admin_comments || "")}</textarea></div>
      <label class="check" style="margin-bottom:12px"><input type="checkbox" id="notify" checked><span>Email the student about this update</span></label>
      <div class="modal-foot" style="justify-content:space-between;flex-wrap:wrap">
        <span>${isSuper() ? `<button class="btn btn-danger btn-sm" id="del">Delete application</button>` : ""}</span>
        <span style="display:flex;gap:10px"><button class="btn btn-outline" data-close>Close</button><button class="btn btn-navy" id="save">Save changes</button></span></div>
      <h3 style="margin-top:20px">History</h3>
      ${(hist || []).map((h) => `<div class="hist"><b>${esc(h.old_status || "—")} → ${esc(h.new_status || "")}</b> <small>${fmtDate(h.created_at, true)}</small>${h.comment ? `<br>${esc(h.comment)}` : ""}</div>`).join("") || `<div class="muted">No changes recorded yet.</div>`}`;
    const mark = () => $$("#sb .btn", m).forEach((b) => b.classList.toggle("sel", b.dataset.s === status));
    mark();
    $("#sb", m).onclick = (e) => { const b = e.target.closest("[data-s]"); if (b) { status = b.dataset.s; mark(); } };
    const signed = async (path, download) => {
      const w = window.open("", "_blank");
      const { data, error } = await sb.storage.from("documents").createSignedUrl(path, 300, download ? { download } : undefined);
      if (error) { if (w) w.close(); errToast(error); return; }
      if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
    };
    $$("[data-view]", m).forEach((b) => b.onclick = () => signed(b.dataset.view));
    $$("[data-dl]", m).forEach((b) => b.onclick = () => signed(b.dataset.dl, b.dataset.name));
    $("#save", m).onclick = async () => {
      const btn = $("#save", m); btn.disabled = true; btn.textContent = "Saving…";
      const comment = $("#cmt", m).value.trim();
      const { error: e1 } = await sb.from("applications").update({ status, admin_comments: comment || null }).eq("id", id);
      if (e1) { errToast(e1); btn.disabled = false; btn.textContent = "Save changes"; return; }
      let msg = "Application updated.";
      const notify = $("#notify", m).checked;
      const changed = status !== a.status || comment !== (a.admin_comments || "");
      if (status === "Approved") {
        // creates the registration number + portal login (first time only) and emails the student
        const { data: r, error: e2 } = await sendEmail({ type: "admit", application_id: id, notify: notify && (changed || !stu?.reg_no) });
        if (e2 || !r?.reg_no) {
          toast("Saved, but the student login could not be created: " + (e2?.message || r?.error || "unknown error"), "err");
          m.remove(); route(true); badges(); return;
        }
        msg += ` Registration number ${r.reg_no}.` + (notify && (changed || !stu?.reg_no) ? (r.sent ? " Login email sent." : " (Email not sent: " + (r.reason || "check email setup") + ")") : "");
      } else if (notify && changed) {
        const { data: r, error: e2 } = await sendEmail({ type: "status", application_id: id });
        msg += e2 || !r?.sent ? " (Email not sent: " + (r?.reason || e2?.message || "check the email setup") + ")" : " Email sent to student.";
      }
      toast(msg, "ok"); m.remove(); route(true); badges();
    };
    $$("[data-trview]", m).forEach((b) => (b.onclick = async () => { const { data } = await sb.storage.from("student-files").createSignedUrl(b.dataset.trview, 120); if (data) window.open(data.signedUrl, "_blank"); }));
    $$("[data-trdel]", m).forEach((b) => (b.onclick = async () => {
      if (!confirmBox("Delete this transcript?")) return;
      await sb.storage.from("student-files").remove([b.dataset.path]);
      const { error: e } = await sb.from("student_resources").delete().eq("id", b.dataset.trdel);
      if (e) return errToast(e); toast("Transcript deleted.", "ok"); m.remove(); openApp(id);
    }));
    const tsend = $("#trSend", m);
    if (tsend) tsend.onclick = async () => {
      const f = $("#trFile", m).files[0], period = $("#trPeriod", m).value.trim() || "Final";
      if (!f) return toast("Choose the transcript file first.", "err");
      if (f.size > 10485760) return toast("File is larger than 10 MB.", "err");
      tsend.disabled = true; tsend.textContent = "Sending…";
      try {
        const path = await uploadStudentFile("transcript/" + stu.id, f);
        const { error: e } = await sb.from("student_resources").insert({ kind: "transcript", title: "End of exam transcript", student_id: stu.id, period, file_path: path, file_name: f.name });
        if (e) { await sb.storage.from("student-files").remove([path]); throw e; }
        toast("Transcript sent. The student can download it after rating their tutors.", "ok"); m.remove(); openApp(id);
      } catch (err) { errToast(err); tsend.disabled = false; tsend.textContent = "Send transcript to student"; }
    };
    const rs = $("#resend", m), rp = $("#resetpw", m);
    const act = (btn, opts, okMsg) => btn && (btn.onclick = async () => {
      if (opts.reset_password && !confirmBox("Reset this student's password back to their ID / passport number and email them?")) return;
      btn.disabled = true;
      const { data: r, error: e } = await sendEmail({ type: "admit", application_id: id, notify: true, ...opts });
      btn.disabled = false;
      if (e || !r?.reg_no) return toast(e?.message || r?.error || "Failed", "err");
      toast(r.sent ? okMsg : "Done, but the email was not sent: " + (r.reason || "check email setup"), r.sent ? "ok" : "err");
    });
    act(rs, {}, "Login email sent.");
    act(rp, { reset_password: true }, "Password reset to the ID number and email sent.");
    const del = $("#del", m);
    if (del) del.onclick = async () => {
      if (!confirmBox(`Permanently delete application ${a.reference_number} (${a.full_name}) and its documents? This cannot be undone.`)) return;
      del.disabled = true;
      if (docs?.length) await sb.storage.from("documents").remove(docs.map((d) => d.file_path));
      const { error: e } = await sb.from("applications").delete().eq("id", id);
      if (e) { errToast(e); del.disabled = false; return; }
      toast("Application deleted.", "ok"); m.remove(); route(true); badges();
    };
  }

  // ---------- courses ----------
  async function courses() {
    const { data } = await sb.from("courses").select("*").order("name");
    const dn = Object.fromEntries(S.depts.map((d) => [d.id, d.name]));
    view().innerHTML = head("Courses", `<button class="btn btn-gold btn-sm" id="add">+ Add course</button>`) + `
      <div class="panel"><div class="toolbar"><input type="search" id="cq" placeholder="Search courses…"></div>
      <div class="table-wrap"><table class="t"><thead><tr><th>Course</th><th>Department</th><th>Level</th><th>Duration</th><th>Fee (KES)</th><th>Status</th><th></th></tr></thead><tbody id="cb"></tbody></table></div></div>`;
    const fields = (v = {}) => [
      { key: "name", label: "Course name", required: true },
      { key: "department_id", label: "Department", type: "select", required: true, options: S.depts.map((d) => [d.id, d.name]) },
      { key: "subcategory", label: "Sub-category (for short courses)", hint: "e.g. Beauty, Hairdressing and Personal Care" },
      { key: "level", label: "Level", type: "select", options: ["Short Course", "Certificate", "Diploma", "Higher Diploma"] },
      { key: "duration", label: "Duration", hint: "e.g. 3 months, 6 weeks, 2 years" },
      { key: "fee", label: "Tuition fee (KES)", type: "number", step: "1" },
      { key: "entry_requirements", label: "Minimum entry requirements", type: "textarea" },
      { key: "description", label: "Course description", type: "textarea" },
      { key: "is_featured", label: "Featured on homepage", type: "checkbox" },
      { key: "is_active", label: "Active (visible and open for applications)", type: "checkbox", default: true },
    ];
    const render = () => {
      const q = $("#cq").value.toLowerCase();
      $("#cb").innerHTML = (data || []).filter((c) => c.name.toLowerCase().includes(q)).map((c) => `<tr><td><b>${esc(c.name)}</b>${c.is_featured ? " ★" : ""}</td><td>${esc(dn[c.department_id] || "")}${c.subcategory ? `<br><small class="muted">${esc(c.subcategory)}</small>` : ""}</td><td>${esc(c.level)}</td><td>${esc(c.duration || "—")}</td><td>${c.fee != null ? Number(c.fee).toLocaleString() : "—"}</td>
        <td><span class="${c.is_active ? "tag-on" : "tag-off"}">${c.is_active ? "Active" : "Hidden"}</span></td>
        <td><div class="rowact"><button class="btn btn-outline btn-sm" data-e="${c.id}">Edit</button><button class="btn btn-danger btn-sm" data-d="${c.id}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="7" class="center muted">No courses.</td></tr>`;
    };
    render(); $("#cq").oninput = render;
    const save = (id) => async (v) => {
      v.updated_at = new Date().toISOString();
      const { error } = id ? await sb.from("courses").update(v).eq("id", id) : await sb.from("courses").insert(v);
      if (error) throw error; toast("Course saved.", "ok"); route(true);
    };
    $("#add").onclick = () => formModal({ title: "Add course", fields: fields(), onSubmit: save(null) });
    view().onclick = (e) => {
      const ed = e.target.closest("[data-e]"), dl = e.target.closest("[data-d]");
      if (ed) { const c = data.find((x) => x.id === ed.dataset.e); formModal({ title: "Edit course", fields: fields(), values: c, onSubmit: save(c.id) }); }
      if (dl) { const c = data.find((x) => x.id === dl.dataset.d);
        if (!confirmBox(`Delete "${c.name}"? Existing applications keep the course name. (Tip: untick "Active" to hide it instead.)`)) return;
        sb.from("courses").delete().eq("id", c.id).then(({ error }) => { if (error) errToast(error); else { toast("Course deleted.", "ok"); route(true); } }); }
    };
  }

  // ---------- departments ----------
  async function departments() {
    const { data } = await sb.from("departments").select("*").order("sort_order");
    view().innerHTML = head("Departments", `<button class="btn btn-gold btn-sm" id="add">+ Add department</button>`) + `
      <div class="panel"><div class="table-wrap"><table class="t"><thead><tr><th>Order</th><th>Name</th><th>Description</th><th></th></tr></thead><tbody>
      ${(data || []).map((d) => `<tr><td>${d.sort_order}</td><td><b>${esc(d.name)}</b></td><td>${esc(d.description || "")}</td><td><div class="rowact"><button class="btn btn-outline btn-sm" data-e="${d.id}">Edit</button><button class="btn btn-danger btn-sm" data-d="${d.id}">Delete</button></div></td></tr>`).join("")}</tbody></table></div></div>`;
    const fields = [{ key: "name", label: "Name", required: true }, { key: "description", label: "Description", type: "textarea" }, { key: "sort_order", label: "Display order", type: "number", default: 0 }];
    const save = (id) => async (v) => {
      v.sort_order = v.sort_order ?? 0;
      if (!id) v.slug = v.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + Math.random().toString(36).slice(2, 6);
      const { error } = id ? await sb.from("departments").update(v).eq("id", id) : await sb.from("departments").insert(v);
      if (error) throw error; toast("Department saved.", "ok"); route(true);
    };
    $("#add").onclick = () => formModal({ title: "Add department", fields, onSubmit: save(null) });
    view().onclick = (e) => {
      const ed = e.target.closest("[data-e]"), dl = e.target.closest("[data-d]");
      if (ed) { const d = data.find((x) => x.id === ed.dataset.e); formModal({ title: "Edit department", fields, values: d, onSubmit: save(d.id) }); }
      if (dl) { const d = data.find((x) => x.id === dl.dataset.d); if (!confirmBox(`Delete "${d.name}"?`)) return;
        sb.from("departments").delete().eq("id", d.id).then(({ error }) => { if (error) toast(error.code === "23503" ? "This department still has courses. Move or delete them first." : error.message, "err"); else { toast("Department deleted.", "ok"); route(true); } }); }
    };
  }

  // ---------- announcements ----------
  async function announcements() {
    const { data } = await sb.from("announcements").select("*").order("created_at", { ascending: false });
    view().innerHTML = head("News & Announcements", `<button class="btn btn-gold btn-sm" id="add">+ Post announcement</button>`) + `
      <div class="panel"><div class="table-wrap"><table class="t"><thead><tr><th>Date</th><th>Title</th><th>Status</th><th></th></tr></thead><tbody>
      ${(data || []).map((n) => `<tr><td>${fmtDate(n.created_at)}</td><td><b>${esc(n.title)}</b><br><small class="muted">${esc((n.body || "").slice(0, 90))}</small></td><td><span class="${n.published ? "tag-on" : "tag-off"}">${n.published ? "Published" : "Draft"}</span></td>
      <td><div class="rowact"><button class="btn btn-outline btn-sm" data-e="${n.id}">Edit</button><button class="btn btn-danger btn-sm" data-d="${n.id}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="4" class="center muted">No announcements.</td></tr>`}</tbody></table></div></div>`;
    const fields = [{ key: "title", label: "Title", required: true }, { key: "body", label: "Message", type: "textarea", required: true },
      { key: "image_file", label: "Image (optional, JPG/PNG/WebP, max 3 MB)", type: "file", accept: "image/jpeg,image/png,image/webp" }, { key: "published", label: "Published", type: "checkbox", default: true }];
    const save = (id, oldImg) => async (v) => {
      const row = { title: v.title, body: v.body, published: v.published, image_url: oldImg || null };
      if (v.image_file) {
        if (v.image_file.size > 3145728) throw new Error("Image is larger than 3 MB.");
        const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[v.image_file.type]; if (!ext) throw new Error("Use a JPG, PNG or WebP image.");
        const path = `news/${crypto.randomUUID()}.${ext}`;
        const { error: ue } = await sb.storage.from("site-images").upload(path, v.image_file, { contentType: v.image_file.type }); if (ue) throw ue;
        row.image_url = sb.storage.from("site-images").getPublicUrl(path).data.publicUrl;
      }
      const { error } = id ? await sb.from("announcements").update(row).eq("id", id) : await sb.from("announcements").insert(row);
      if (error) throw error; toast("Announcement saved.", "ok"); route(true);
    };
    $("#add").onclick = () => formModal({ title: "Post announcement", fields, onSubmit: save(null) });
    view().onclick = (e) => {
      const ed = e.target.closest("[data-e]"), dl = e.target.closest("[data-d]");
      if (ed) { const n = data.find((x) => x.id === ed.dataset.e); formModal({ title: "Edit announcement", fields, values: { ...n, image_file: n.image_url }, onSubmit: save(n.id, n.image_url) }); }
      if (dl) { if (!confirmBox("Delete this announcement?")) return; sb.from("announcements").delete().eq("id", dl.dataset.d).then(({ error }) => { if (error) errToast(error); else { toast("Deleted.", "ok"); route(true); } }); }
    };
  }

  // ---------- messages ----------
  async function messages() {
    const { data } = await sb.from("contact_messages").select("*").order("created_at", { ascending: false }).limit(200);
    view().innerHTML = head("Contact Messages") + `<div class="panel"><div class="table-wrap"><table class="t"><thead><tr><th>Date</th><th>From</th><th>Message</th><th></th></tr></thead><tbody>
      ${(data || []).map((m) => `<tr class="${m.is_read ? "" : "unread"}"><td>${fmtDate(m.created_at, true)}</td><td>${esc(m.name)}<br><small><a href="mailto:${esc(m.email)}">${esc(m.email)}</a>${m.phone ? " · " + esc(m.phone) : ""}</small></td><td style="white-space:pre-line;max-width:420px">${esc(m.message)}</td>
      <td><div class="rowact">${m.is_read ? "" : `<button class="btn btn-outline btn-sm" data-r="${m.id}">Mark read</button>`}<button class="btn btn-danger btn-sm" data-d="${m.id}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="4" class="center muted" style="padding:30px">No messages yet.</td></tr>`}</tbody></table></div></div>`;
    view().onclick = async (e) => {
      const r = e.target.closest("[data-r]"), d = e.target.closest("[data-d]");
      if (r) { await sb.from("contact_messages").update({ is_read: true }).eq("id", r.dataset.r); route(true); badges(); }
      if (d && confirmBox("Delete this message?")) { await sb.from("contact_messages").delete().eq("id", d.dataset.d); route(true); badges(); }
    };
  }

  // ---------- settings (contact details etc.) ----------
  async function settings() {
    const { data } = await sb.from("site_settings").select("key,value");
    const s = Object.fromEntries((data || []).map((r) => [r.key, r.value || ""]));
    if (!("ticker_text" in s)) s.ticker_text = window.TICKER_DEFAULT;
    if (!("ticker_link" in s)) s.ticker_link = "apply.html";
    const inp = (k, label, hint = "", type = "text") => `<div class="fld"><label>${label}</label><input type="${type}" name="${k}" value="${esc(s[k])}">${hint ? `<span class="hint">${hint}</span>` : ""}</div>`;
    const ta = (k, label, hint = "") => `<div class="fld"><label>${label}</label><textarea name="${k}" style="min-height:120px">${esc(s[k])}</textarea>${hint ? `<span class="hint">${hint}</span>` : ""}</div>`;
    view().innerHTML = head("Settings & Contact Details") + `<form id="sf" class="panel" novalidate>
      <h3>Contact details <span class="hint">(shown in the website header, footer and Contact page)</span></h3>
      <div class="row">${inp("phone", "Phone number")}${inp("whatsapp", "WhatsApp number", "With country code, e.g. 254712345678. Leave blank to hide the WhatsApp button.")}</div>
      <div class="row">${inp("email", "Email address", "", "email")}${inp("website", "Website", "Full link, e.g. https://www.bingwainstitute.ac.ke")}</div>
      ${inp("office_hours", "Office hours")}
      ${inp("address", "Physical address / location")}
      ${inp("map_embed_url", "Google Maps embed link", "Google Maps > Share > Embed a map > copy the HTML. You can paste the whole iframe code or just the src link.")}
      <h3 style="margin-top:20px">Social media <span class="hint">(full links starting with https://)</span></h3>
      <div class="row">${inp("facebook", "Facebook")}${inp("instagram", "Instagram")}</div><div class="row">${inp("twitter", "X / Twitter")}${inp("tiktok", "TikTok")}</div>${inp("youtube", "YouTube")}
      <h3 style="margin-top:20px">Scrolling notice bar <span class="hint">(moves right to left under the logo on every page)</span></h3>
      ${ta("ticker_text", "Notice text", "One message per line. Several lines scroll one after another. Clear it to hide the bar.")}
      <div class="row"><div class="fld"><label>Show the notice bar</label><select name="ticker_enabled"><option value="on"${s.ticker_enabled === "off" ? "" : " selected"}>Yes, show it</option><option value="off"${s.ticker_enabled === "off" ? " selected" : ""}>No, hide it</option></select></div>
      ${inp("ticker_link", "Click goes to", "Optional. A page like apply.html or a full https:// link. Leave blank for no link.")}</div>
      <h3 style="margin-top:20px">Website content</h3>
      ${ta("fees_note", "Fees page note")}
      ${ta("admission_requirements", "Admission requirements", "One item per line.")}
      ${ta("entry_qualifications", "Entry qualifications / who can apply", "One item per line.")}
      <button type="button" class="btn btn-navy" id="ssave">Save settings</button> <span class="hint">admin script v3</span></form>`;
    const fail = (msg) => { toast(msg, "err"); let n = $("#snote"); if (!n) { n = document.createElement("div"); n.id = "snote"; n.style.marginTop = "12px"; $("#ssave").after(n); } n.innerHTML = `<div class="alert alert-err">Not saved: ${esc(msg)}</div>`; };
    const saveSettings = async () => {
      const fd = Object.fromEntries(new FormData($("#sf"))); const rows = [];
      let map = (fd.map_embed_url || "").trim(); const mm = map.match(/src=["']([^"']+)["']/i); if (mm) map = mm[1];
      if (map && !/^https:\/\/(www\.google\.com|maps\.google\.com)\/maps/i.test(map)) { return fail("The map link must be a Google Maps embed link (Google Maps > Share > Embed a map). Clear the field if you do not have one."); }
      fd.map_embed_url = map;
      for (const k of ["facebook", "instagram", "twitter", "tiktok", "youtube"]) if (fd[k] && !/^https?:\/\//i.test(fd[k])) return fail(`${k}: the link must start with https:// (or leave it blank)`);
      for (const [key, value] of Object.entries(fd)) rows.push({ key, value: String(value).trim(), updated_at: new Date().toISOString() });
      const btn = $("#ssave"); btn.disabled = true; btn.textContent = "Saving…";
      let note = $("#snote"); if (!note) { note = document.createElement("div"); note.id = "snote"; note.style.marginTop = "12px"; btn.after(note); }
      note.innerHTML = "";
      try {
        const req = sb.from("site_settings").upsert(rows, { onConflict: "key" }).select("key");
        const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error("Timed out. Refresh the page (F5), log in again and retry.")), 20000));
        const { data: saved, error } = await Promise.race([req, timeout]);
        if (error) throw error;
        if (!saved || !saved.length) throw new Error("Nothing was saved. Your session may have expired: log out, log in and try again.");
        toast("Settings saved. The website now shows your new details.", "ok");
        note.innerHTML = `<div class="alert alert-ok">Saved at ${new Date().toLocaleTimeString()}.</div>`;
      } catch (err) {
        console.error("settings save failed", err);
        toast(err.message || String(err), "err");
        note.innerHTML = `<div class="alert alert-err">Not saved: ${esc(err.message || err)}</div>`;
      } finally {
        btn.disabled = false; btn.textContent = "Save settings";
      }
    };
    // works on button click, and on Enter inside a field
    $("#ssave").onclick = (e) => { e.preventDefault(); saveSettings(); };
    $("#sf").onsubmit = (e) => { e.preventDefault(); saveSettings(); };
  }

  // ---------- admin users ----------
  // ---------- student files, tutors, appraisals ----------
  const safeName = (n) => String(n).replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80);
  async function uploadStudentFile(folder, file) {
    const path = `${folder}/${(crypto.randomUUID ? crypto.randomUUID() : Date.now() + "" + Math.random().toString(16).slice(2))}-${safeName(file.name)}`;
    const { error } = await sb.storage.from("student-files").upload(path, file, { contentType: file.type || "application/octet-stream" });
    if (error) throw new Error(error.message.includes("mime") ? "That file type is not allowed. Use PDF, JPG, PNG, Word or Excel." : error.message);
    return path;
  }
  async function adminApi(path, body) {
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (session ? session.access_token : "") }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || d.reason || "Request failed (" + r.status + ")");
    return d;
  }
  const courseOpts = (allLabel) => [["", allLabel], ...S.courses.map((c) => [c.id, c.name])];
  const courseName = (id) => (S.courses.find((c) => c.id === id) || {}).name || "All students";
  const KIND_LABEL = { timetable: "🗓 Timetable", fees: "💰 Fee structure", document: "📁 Document" };

  async function files() {
    const [{ data: res }, { data: notes }, { data: stus }, { data: apps }, { data: appr }] = await Promise.all([
      sb.from("student_resources").select("*").order("created_at", { ascending: false }),
      sb.from("class_announcements").select("*").order("created_at", { ascending: false }).limit(50),
      sb.from("students").select("id,reg_no,application_id"),
      sb.from("applications").select("id,full_name").eq("status", "Approved"),
      sb.from("tutor_appraisals").select("student_id,period"),
    ]);
    const shared = (res || []).filter((r) => r.kind !== "transcript"), trs = (res || []).filter((r) => r.kind === "transcript");
    const nameOfStudent = (sid) => { const st = (stus || []).find((x) => x.id === sid); const ap = st && (apps || []).find((x) => x.id === st.application_id); return st ? `${ap ? ap.full_name : "Student"} (${st.reg_no})` : "—"; };
    view().innerHTML = head("Student Files & Notices", `<button class="btn btn-gold btn-sm" id="up">+ Upload file</button> <button class="btn btn-navy btn-sm" id="note">+ Post notice</button>`) + `
      <div class="alert alert-info">Use <b>+ Upload file</b> to send a timetable, fee structure or document to all students or one course, or choose <b>Transcript</b> to send one student their own transcript. (You can also send a transcript from inside the student's application.)</div>
      <div class="panel"><h3 style="margin:0 0 8px">Timetables, fee structures and documents</h3><div class="table-wrap"><table class="t"><thead><tr><th>Type</th><th>Title</th><th>For</th><th>Posted</th><th></th></tr></thead><tbody>
      ${shared.map((r) => `<tr><td>${KIND_LABEL[r.kind] || r.kind}</td><td><b>${esc(r.title)}</b><br><small class="muted">${esc(r.file_name || "")}${r.note ? " · " + esc(r.note) : ""}</small></td><td>${esc(courseName(r.course_id))}</td><td>${fmtDate(r.created_at)}</td>
      <td><div class="rowact"><button class="btn btn-outline btn-sm" data-v="${esc(r.file_path)}">View</button><button class="btn btn-danger btn-sm" data-d="${r.id}" data-p="${esc(r.file_path)}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="5" class="center muted">Nothing uploaded yet.</td></tr>`}</tbody></table></div></div>
      <div class="panel" style="margin-top:18px"><h3 style="margin:0 0 8px">Transcripts sent</h3><div class="table-wrap"><table class="t"><thead><tr><th>Student</th><th>Period</th><th>Sent</th><th>Tutor appraisal</th><th></th></tr></thead><tbody>
      ${trs.map((r) => { const done = (appr || []).some((a) => a.student_id === r.student_id && a.period === (r.period || "Final")); return `<tr><td>${esc(nameOfStudent(r.student_id))}</td><td>${esc(r.period || "")}</td><td>${fmtDate(r.created_at)}</td><td>${done ? `<span class="tag-on">Submitted, download unlocked</span>` : `<span class="tag-off">Not yet</span>`}</td>
      <td><div class="rowact"><button class="btn btn-outline btn-sm" data-v="${esc(r.file_path)}">View</button><button class="btn btn-danger btn-sm" data-d="${r.id}" data-p="${esc(r.file_path)}">Delete</button></div></td></tr>`; }).join("") || `<tr><td colspan="5" class="center muted">No transcripts sent yet.</td></tr>`}</tbody></table></div></div>
      <div class="panel" style="margin-top:18px"><h3 style="margin:0 0 8px">Notices to students</h3><div class="table-wrap"><table class="t"><thead><tr><th>Date</th><th>Title</th><th>From</th><th>For</th><th></th></tr></thead><tbody>
      ${(notes || []).map((n) => `<tr><td>${fmtDate(n.created_at)}</td><td><b>${esc(n.title)}</b><br><small class="muted">${esc((n.body || "").slice(0, 100))}</small></td><td>${esc(n.author_name)} <small class="muted">(${n.author_type})</small></td><td>${esc(courseName(n.course_id))}</td><td><button class="btn btn-danger btn-sm" data-n="${n.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="5" class="center muted">No notices yet.</td></tr>`}</tbody></table></div></div>`;

    const studentOpts = [["", "(only for a transcript)"], ...(stus || []).map((st) => { const ap = (apps || []).find((x) => x.id === st.application_id); return [st.id, `${ap ? ap.full_name : "Student"} (${st.reg_no})`]; }).sort((a, b) => a[1].localeCompare(b[1]))];
    $("#up").onclick = () => formModal({
      title: "Upload file for students", submitLabel: "Upload",
      values: { kind: "timetable", period: "End of course" },
      fields: [{ key: "kind", label: "What is it?", type: "select", options: [["timetable", "Timetable"], ["fees", "Fee structure"], ["document", "Other document"], ["transcript", "Transcript (for ONE student)"]] },
        { key: "title", label: "Title", hint: 'e.g. "Timetable – Term 1 2027". Not needed for a transcript.' },
        { key: "course_id", label: "Send to (timetable / fees / document)", type: "select", options: courseOpts("All students") },
        { key: "student_id", label: "Student (transcript only)", type: "select", options: studentOpts },
        { key: "period", label: "Exam period (transcript only)", hint: "The student rates their tutors for this period before the download unlocks." },
        { key: "note", label: "Note (optional)" },
        { key: "file", label: "File (PDF, JPG, PNG, Word or Excel, max 10 MB)", type: "file", accept: ".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx", required: true }],
      onSubmit: async (v) => {
        if (!v.file) throw new Error("Choose a file.");
        if (v.file.size > 10485760) throw new Error("File is larger than 10 MB.");
        const isTr = v.kind === "transcript";
        if (isTr && !v.student_id) throw new Error("Choose the student this transcript is for.");
        if (!isTr && !(v.title || "").trim()) throw new Error("Enter a title.");
        const path = await uploadStudentFile(isTr ? "transcript/" + v.student_id : v.kind, v.file);
        const row = isTr
          ? { kind: "transcript", title: "End of exam transcript", student_id: v.student_id, period: (v.period || "").trim() || "Final", note: v.note || null, file_path: path, file_name: v.file.name }
          : { kind: v.kind, title: v.title, note: v.note || null, course_id: v.course_id || null, file_path: path, file_name: v.file.name };
        const { error } = await sb.from("student_resources").insert(row);
        if (error) { await sb.storage.from("student-files").remove([path]); throw error; }
        toast(isTr ? "Transcript sent. The student can download it after rating their tutors." : "Uploaded. Students can see it now.", "ok"); route(true);
      },
    });
    $("#note").onclick = () => formModal({
      title: "Post notice to students", submitLabel: "Post",
      fields: [{ key: "title", label: "Title", required: true }, { key: "body", label: "Message", type: "textarea", required: true }, { key: "course_id", label: "Send to", type: "select", options: courseOpts("All students") }],
      onSubmit: async (v) => {
        const { error } = await sb.from("class_announcements").insert({ title: v.title, body: v.body, course_id: v.course_id || null, author_type: "admin", author_name: S.name || "Administration" });
        if (error) throw error; toast("Notice posted.", "ok"); route(true);
      },
    });
    view().onclick = async (e) => {
      const vw = e.target.closest("[data-v]"), dl = e.target.closest("[data-d]"), nt = e.target.closest("[data-n]");
      if (vw) { const { data } = await sb.storage.from("student-files").createSignedUrl(vw.dataset.v, 120); if (data) window.open(data.signedUrl, "_blank"); }
      if (dl && confirmBox("Delete this file? Students will no longer see it.")) {
        await sb.storage.from("student-files").remove([dl.dataset.p]);
        const { error } = await sb.from("student_resources").delete().eq("id", dl.dataset.d);
        if (error) errToast(error); else { toast("Deleted.", "ok"); route(true); }
      }
      if (nt && confirmBox("Delete this notice?")) { const { error } = await sb.from("class_announcements").delete().eq("id", nt.dataset.n); if (error) errToast(error); else { toast("Deleted.", "ok"); route(true); } }
    };
  }

  async function tutors() {
    const [{ data: ts }, { data: links }] = await Promise.all([sb.from("tutors").select("*").order("full_name"), sb.from("tutor_courses").select("*")]);
    const classesOf = (tid) => (links || []).filter((l) => l.tutor_id === tid).map((l) => l.course_id);
    view().innerHTML = head("Tutors", `<button class="btn btn-gold btn-sm" id="add">+ Add tutor</button>`) + `
      <div class="alert alert-info">Tutors log in at <b>/tutor-login.html</b> with their email and the temporary password shown when you create the account (it is also emailed). A tutor's <b>classes</b> are the courses you tick here: they can send announcements to those students and start online classes.</div>
      <div class="panel"><div class="table-wrap"><table class="t"><thead><tr><th>Name</th><th>Email / Phone</th><th>Classes</th><th>Status</th><th></th></tr></thead><tbody>
      ${(ts || []).map((t) => `<tr><td><b>${esc(t.full_name)}</b></td><td>${esc(t.email)}<br><small class="muted">${esc(t.phone || "")}</small></td><td>${classesOf(t.id).map((id) => esc(courseName(id))).join(", ") || "<span class=muted>none</span>"}</td>
      <td><span class="${t.active ? "tag-on" : "tag-off"}">${t.active ? "Active" : "Switched off"}</span></td>
      <td><div class="rowact"><button class="btn btn-outline btn-sm" data-e="${t.id}">Edit</button><button class="btn btn-outline btn-sm" data-r="${t.id}">Reset password</button></div></td></tr>`).join("") || `<tr><td colspan="5" class="center muted">No tutors yet.</td></tr>`}</tbody></table></div></div>`;

    const modal = (t) => {
      const mine = t ? classesOf(t.id) : [];
      const m = openModal(`<div class="modal-head"><h3>${t ? "Edit tutor" : "Add tutor"}</h3><button class="x" data-close>&times;</button></div>
        <form class="modal-body" novalidate><div class="alert alert-err" style="display:none" id="fmErr"></div>
        <div class="fld"><label>Full name <span class="req">*</span></label><input name="full_name" value="${esc(t?.full_name || "")}"></div>
        <div class="fld"><label>Email <span class="req">*</span></label><input name="email" type="email" value="${esc(t?.email || "")}" ${t ? "disabled" : ""}></div>
        <div class="fld"><label>Phone</label><input name="phone" value="${esc(t?.phone || "")}"></div>
        <div class="fld"><label>Classes this tutor teaches (tick all that apply)</label><div style="max-height:200px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:8px">
          ${S.courses.map((c) => `<label class="check" style="display:flex;gap:8px;margin:4px 0"><input type="checkbox" name="course" value="${c.id}" ${mine.includes(c.id) ? "checked" : ""}><span>${esc(c.name)}</span></label>`).join("")}</div></div>
        ${t ? `<div class="fld"><label class="check"><input type="checkbox" name="active" ${t.active ? "checked" : ""}><span>Account active</span></label></div>` : ""}
        <div class="modal-foot"><button type="button" class="btn btn-outline" data-close>Cancel</button><button class="btn btn-navy">${t ? "Save" : "Create tutor"}</button></div></form>`);
      const form = $("form", m), showErr = (x) => { const b = $("#fmErr", m); b.textContent = x; b.style.display = "block"; };
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const f = form.elements, course_ids = $$("input[name=course]:checked", form).map((x) => x.value);
        if (!f.full_name.value.trim()) return showErr("Enter the tutor's name.");
        if (!t && !f.email.value.trim()) return showErr("Enter the tutor's email.");
        const btn = $(".btn-navy", form); btn.disabled = true;
        try {
          if (t) { await adminApi("/api/admin/tutor", { action: "update", id: t.id, full_name: f.full_name.value, phone: f.phone.value, active: f.active.checked, course_ids }); m.remove(); toast("Tutor saved.", "ok"); route(true); }
          else {
            const r = await adminApi("/api/admin/tutor", { action: "create", full_name: f.full_name.value, email: f.email.value, phone: f.phone.value, course_ids });
            m.remove(); route(true); showPassword(f.email.value, r);
          }
        } catch (err) { showErr(err.message); btn.disabled = false; }
      });
    };
    const showPassword = (email, r) => openModal(`<div class="modal-head"><h3>Tutor login</h3><button class="x" data-close>&times;</button></div><div class="modal-body">
      <div class="alert alert-ok"><b>Account ready.</b> Give the tutor these details (shown only once):<br><br>Email: <b>${esc(email)}</b><br>Temporary password: <b style="font-size:1.2rem;letter-spacing:1px">${esc(r.temp_password)}</b><br>Login page: <b>/tutor-login.html</b></div>
      <p class="muted">${r.sent ? "The same details were emailed to the tutor." : "Email was not sent (" + esc(r.reason || "email not set up") + "). Please give the password to the tutor yourself."}</p>
      <div class="modal-foot"><button class="btn btn-navy" data-close>Done</button></div></div>`);
    $("#add").onclick = () => modal(null);
    view().onclick = async (e) => {
      const ed = e.target.closest("[data-e]"), rs = e.target.closest("[data-r]");
      if (ed) modal(ts.find((x) => x.id === ed.dataset.e));
      if (rs) { const t = ts.find((x) => x.id === rs.dataset.r); if (!confirmBox(`Reset ${t.full_name}'s password? A new temporary password will be created.`)) return;
        try { const r = await adminApi("/api/admin/tutor", { action: "reset_password", id: t.id }); showPassword(t.email, r); } catch (err) { errToast(err); } }
    };
  }

  async function appraisals() {
    const [{ data: rows }, { data: ts }, { data: stus }, { data: apps }] = await Promise.all([
      sb.from("tutor_appraisals").select("*").order("created_at", { ascending: false }),
      sb.from("tutors").select("id,full_name").order("full_name"),
      sb.from("students").select("id,reg_no,application_id"),
      sb.from("applications").select("id,full_name").eq("status", "Approved"),
    ]);
    const who = (sid) => { const st = (stus || []).find((x) => x.id === sid); const ap = st && (apps || []).find((x) => x.id === st.application_id); return st ? `${ap ? ap.full_name : "Student"} (${st.reg_no})` : "—"; };
    const stars = (n) => "★".repeat(Math.round(n)) + "☆".repeat(5 - Math.round(n));
    const cards = (ts || []).map((t) => {
      const mine = (rows || []).filter((r) => r.tutor_id === t.id);
      if (!mine.length) return `<div class="panel" style="margin-bottom:16px"><h3 style="margin:0">${esc(t.full_name)}</h3><p class="muted" style="margin:6px 0 0">No appraisals yet.</p></div>`;
      const avg = mine.reduce((a, r) => a + r.rating, 0) / mine.length;
      const dist = [5, 4, 3, 2, 1].map((n) => { const c = mine.filter((r) => r.rating === n).length; return `<div style="display:flex;align-items:center;gap:8px;font-size:.85rem"><span style="width:14px">${n}</span><div style="flex:1;background:#eef1f7;border-radius:6px;height:10px"><div style="width:${Math.round((c / mine.length) * 100)}%;background:var(--gold);height:10px;border-radius:6px"></div></div><span style="width:26px;text-align:right">${c}</span></div>`; }).join("");
      return `<div class="panel" style="margin-bottom:16px"><div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px"><div><h3 style="margin:0">${esc(t.full_name)}</h3>
        <div style="font-size:1.5rem;color:var(--gold)">${stars(avg)} <b style="color:var(--navy);font-size:1.1rem">${avg.toFixed(1)}</b> <span class="muted" style="font-size:.9rem">/ 5 · ${mine.length} rating${mine.length === 1 ? "" : "s"}</span></div></div><div style="min-width:220px">${dist}</div></div>
        <details style="margin-top:10px"><summary style="cursor:pointer;font-weight:700;color:var(--navy)">Show individual ratings and comments</summary><div class="table-wrap"><table class="t"><thead><tr><th>Student</th><th>Rating</th><th>Comment</th><th>Period</th><th>Date</th></tr></thead><tbody>
        ${mine.map((r) => `<tr><td>${esc(who(r.student_id))}</td><td><b>${r.rating}</b>/5</td><td>${esc(r.comment || "")}</td><td>${esc(r.period)}</td><td>${fmtDate(r.created_at)}</td></tr>`).join("")}</tbody></table></div></details></div>`;
    }).join("");
    view().innerHTML = head("Tutor Appraisals") + `<div class="alert alert-info">Students rate their tutors from 1 (lowest) to 5 (highest) before they can download their transcript. Only administrators can see these results.</div>` + (cards || `<div class="panel"><p class="muted" style="margin:0">No tutors yet. Add tutors first.</p></div>`);
  }

  async function admins() {
    const { data, error } = await sb.rpc("list_admins"); if (error) throw error;
    view().innerHTML = head("Admin Users", `<button class="btn btn-gold btn-sm" id="add">+ Add admin</button>`) + `
      <div class="alert alert-info">To add an admin, first create their account in Supabase (Authentication &gt; Users &gt; Add user) or have them sign up on the Status page, then add their email here.</div>
      <div class="panel"><div class="table-wrap"><table class="t"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Since</th><th></th></tr></thead><tbody>
      ${(data || []).map((a) => `<tr><td><b>${esc(a.full_name || "—")}</b></td><td>${esc(a.email)}</td><td>${a.role === "super_admin" ? "Super Admin" : "Admissions Officer"}</td><td>${fmtDate(a.created_at)}</td>
      <td><div class="rowact"><button class="btn btn-outline btn-sm" data-e="${a.user_id}">Edit role</button>${a.user_id === S.user.id ? "" : `<button class="btn btn-danger btn-sm" data-d="${a.user_id}">Remove</button>`}</div></td></tr>`).join("")}</tbody></table></div></div>`;
    const roles = [["admissions_officer", "Admissions Officer (view, approve/reject, manage content)"], ["super_admin", "Super Admin (everything, incl. delete & admin users)"]];
    const grant = (v) => sb.rpc("grant_admin", { p_email: v.email, p_name: v.full_name, p_role: v.role }).then(({ error }) => { if (error) throw error; toast("Admin saved.", "ok"); route(true); });
    $("#add").onclick = () => formModal({ title: "Add admin", fields: [{ key: "email", label: "Account email", type: "email", required: true }, { key: "full_name", label: "Full name", required: true }, { key: "role", label: "Role", type: "select", options: roles }], onSubmit: grant });
    view().onclick = (e) => {
      const ed = e.target.closest("[data-e]"), dl = e.target.closest("[data-d]");
      if (ed) { const a = data.find((x) => x.user_id === ed.dataset.e); formModal({ title: "Edit admin", fields: [{ key: "full_name", label: "Full name", required: true }, { key: "role", label: "Role", type: "select", options: roles }], values: a, onSubmit: (v) => grant({ ...v, email: a.email }) }); }
      if (dl && confirmBox("Remove this admin's access?")) sb.rpc("revoke_admin", { p_user_id: dl.dataset.d }).then(({ error }) => { if (error) errToast(error); else { toast("Admin removed.", "ok"); route(true); } });
    };
  }

  boot();
})();
