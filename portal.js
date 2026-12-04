// BIPS portal API (student files + appraisals, tutor portal, admin tutor management).
// Zero dependencies. Loaded by server.js, which passes in its shared helpers.
module.exports = function createPortal(c) {
  const { sbRest, first, json, readBody, readToken, signToken, cookieHeader, hashPassword, verifyPassword, DUMMY_HASH, failCount, addFail, fails, siteUrl, crypto, env, esc } = c;
  const q = encodeURIComponent;
  const UUID = /^[0-9a-f-]{36}$/i;
  const GENERIC = "Invalid email or password.";

  const sameSite = (req) => {
    if (req.method !== "POST" || !req.headers.origin) return true;
    try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
  };
  const ipOf = (req) => (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const clean = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

  // ---------- shared lookups ----------
  async function studentCtx(req) { const sid = readToken(req, "student"); return sid ? await c.studentContext(sid) : null; }
  async function tutorOf(req) {
    const id = readToken(req, "tutor"); if (!id) return null;
    const t = first(await sbRest(`tutors?select=*&id=eq.${id}`));
    return t && t.active ? t : null;
  }
  async function tutorCourses(tid) {
    const links = (await sbRest(`tutor_courses?select=course_id&tutor_id=eq.${tid}`)) || [];
    const ids = links.map((l) => l.course_id); if (!ids.length) return [];
    return ((await sbRest("courses?select=id,name")) || []).filter((x) => ids.includes(x.id));
  }
  async function tutorsOfCourse(cid) {
    if (!cid) return [];
    const links = (await sbRest(`tutor_courses?select=tutor_id&course_id=eq.${cid}`)) || [];
    if (!links.length) return [];
    return ((await sbRest("tutors?select=id,full_name,active")) || []).filter((t) => t.active && links.some((l) => l.tutor_id === t.id));
  }
  async function appraisalState(st, a, period) {
    const tutors = await tutorsOfCourse(a.course_id);
    const done = (await sbRest(`tutor_appraisals?select=tutor_id&student_id=eq.${st.id}&period=eq.${q(period)}`)) || [];
    return { tutors, missing: tutors.filter((t) => !done.some((d) => d.tutor_id === t.id)) };
  }
  async function signedUrl(path, filename) {
    const key = c.SERVICE();
    const enc = String(path).split("/").map(encodeURIComponent).join("/");
    const r = await fetch(`${c.SUPABASE_URL()}/storage/v1/object/sign/student-files/${enc}`, {
      method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 120 }),
    });
    if (!r.ok) throw new Error("Could not prepare the file: " + (await r.text()));
    const { signedURL } = await r.json();
    return `${c.SUPABASE_URL()}/storage/v1${signedURL}${signedURL.includes("?") ? "&" : "?"}download=${q(filename || "file")}`;
  }
  // the courses a class link is for (empty = legacy link open to any student)
  const roomCourses = (r) => [...new Set([r.course_id, ...(Array.isArray(r.course_ids) ? r.course_ids : [])].filter(Boolean))];
  const tempPassword = () => crypto.randomBytes(9).toString("base64url").replace(/[-_]/g, "x").slice(0, 10);
  const okLink = (req, link) => {
    link = clean(link, 300); if (!link) return "";
    if (/^https:\/\/[^\s"'<>]+$/i.test(link)) return link;
    if (/^\/classroom\.html\?room=[A-Za-z0-9_-]{10,40}$/.test(link)) return siteUrl(req) + link;
    return null;
  };

  // ======================================================================
  async function handle(req, res, p) {
    if (!p.startsWith("/api/student/") && !p.startsWith("/api/tutor/") && !p.startsWith("/api/admin/")) return false;
    if (!sameSite(req)) { json(res, 403, { error: "Forbidden" }); return true; }
    if (!c.SUPABASE_URL() || !c.SERVICE()) { json(res, 500, { error: "Server is missing Supabase settings" }); return true; }
    const ip = ipOf(req);

    // ---------------------------------------------------------------- STUDENT
    if (p === "/api/student/dashboard" && req.method === "GET") {
      const ctx = await studentCtx(req); if (!ctx) { json(res, 401, { error: "Please log in." }); return true; }
      const { st, a } = ctx; const cid = a.course_id || null;
      const [anns, resAll, rooms, tutorsAll] = await Promise.all([
        sbRest("class_announcements?select=*&order=created_at.desc&limit=100"),
        sbRest("student_resources?select=id,kind,title,note,course_id,student_id,period,file_name,created_at&order=created_at.desc&limit=300"),
        sbRest("class_rooms?select=*&ended_at=is.null"),
        sbRest("tutors?select=id,full_name"),
      ]);
      const forMe = (x) => !x.course_id || x.course_id === cid;
      const shared = (kind) => (resAll || []).filter((x) => x.kind === kind && forMe(x)).map((x) => ({ id: x.id, title: x.title, note: x.note, file_name: x.file_name, created_at: x.created_at }));
      const trs = (resAll || []).filter((x) => x.kind === "transcript" && x.student_id === st.id);
      const states = {};
      for (const per of [...new Set(trs.map((t) => t.period || "Final"))]) states[per] = await appraisalState(st, a, per);
      const nameOf = (id) => ((tutorsAll || []).find((t) => t.id === id) || {}).full_name || "";
      json(res, 200, {
        announcements: (anns || []).filter(forMe).slice(0, 30).map((x) => ({ id: x.id, title: x.title, body: x.body, link: x.link, author_name: x.author_name, author_type: x.author_type, created_at: x.created_at })),
        timetable: shared("timetable"), fees: shared("fees"), documents: shared("document"),
        transcripts: trs.map((t) => ({ id: t.id, title: t.title, note: t.note, period: t.period || "Final", file_name: t.file_name, created_at: t.created_at, unlocked: states[t.period || "Final"].missing.length === 0 })),
        appraisals: Object.entries(states).filter(([, s]) => s.missing.length).map(([period, s]) => ({ period, tutors: s.missing.map((t) => ({ id: t.id, name: t.full_name })) })),
        live: (rooms || []).filter((r) => Date.parse(r.expires_at) > Date.now() && (!roomCourses(r).length || roomCourses(r).includes(cid))).map((r) => ({ id: r.id, title: r.title, mode: r.mode, expires_at: r.expires_at, tutor: nameOf(r.tutor_id) })),
      });
      return true;
    }

    if (p === "/api/student/appraisal" && req.method === "POST") {
      const ctx = await studentCtx(req); if (!ctx) { json(res, 401, { error: "Please log in." }); return true; }
      let body; try { body = await readBody(req, 20_000); } catch (e) { json(res, 400, { error: String(e.message) }); return true; }
      const { st, a } = ctx; const period = clean(body.period, 80);
      const trs = ((await sbRest(`student_resources?select=id&kind=eq.transcript&student_id=eq.${st.id}&period=eq.${q(period)}`)) || []);
      if (!period || !trs.length) { json(res, 400, { error: "There is no transcript waiting for that period." }); return true; }
      const state = await appraisalState(st, a, period);
      if (!state.missing.length) { json(res, 200, { ok: true, already: true }); return true; }
      const map = new Map((Array.isArray(body.ratings) ? body.ratings : []).map((r) => [String(r.tutor_id), r]));
      const rows = [];
      for (const t of state.missing) {
        const r = map.get(t.id); const rating = Number(r && r.rating);
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) { json(res, 400, { error: `Please give ${t.full_name} a rating from 1 to 5.` }); return true; }
        rows.push({ student_id: st.id, tutor_id: t.id, period, rating, comment: clean(r.comment, 500) || null });
      }
      await sbRest("tutor_appraisals", { method: "POST", body: JSON.stringify(rows), headers: { Prefer: "return=minimal" } });
      json(res, 200, { ok: true });
      return true;
    }

    let m = p.match(/^\/api\/student\/file\/([0-9a-f-]{36})$/i);
    if (m && req.method === "GET") {
      const ctx = await studentCtx(req); if (!ctx) { json(res, 401, { error: "Please log in." }); return true; }
      const { st, a } = ctx;
      const r = first(await sbRest(`student_resources?select=*&id=eq.${m[1]}`));
      if (!r || !r.file_path) { json(res, 404, { error: "File not found" }); return true; }
      if (r.kind === "transcript") {
        if (r.student_id !== st.id) { json(res, 403, { error: "Forbidden" }); return true; }
        const state = await appraisalState(st, a, r.period || "Final");
        if (state.missing.length) { json(res, 403, { error: "Please submit your tutor appraisal to unlock your transcript." }); return true; }
      } else if (r.course_id && r.course_id !== a.course_id) { json(res, 403, { error: "Forbidden" }); return true; }
      const url = await signedUrl(r.file_path, r.file_name);
      res.writeHead(302, { Location: url, "Cache-Control": "no-store" }); res.end();
      return true;
    }

    // ------------------------------------------------------------------ TUTOR
    if (p === "/api/tutor/login" && req.method === "POST") {
      let body; try { body = await readBody(req, 5_000); } catch (e) { json(res, 400, { error: String(e.message) }); return true; }
      const email = clean(body.email, 200).toLowerCase(), pw = String(body.password || "");
      if (!/^[^\s@,()]+@[^\s@,()]+\.[^\s@,()]+$/.test(email) || !pw || pw.length > 100) { json(res, 400, { error: GENERIC }); return true; }
      if (failCount("te:" + email) >= 5 || failCount("ti:" + ip) >= 25) { json(res, 429, { error: "Too many failed attempts. Please try again in 15 minutes." }); return true; }
      const t = first(await sbRest(`tutors?select=*&email=eq.${q(email)}`));
      const cred = t ? first(await sbRest(`tutor_credentials?select=password_hash,password_changed&tutor_id=eq.${t.id}`)) : null;
      const ok = verifyPassword(pw, cred ? cred.password_hash : DUMMY_HASH);
      if (!t || !cred || !ok) { addFail("te:" + email); addFail("ti:" + ip); json(res, 401, { error: GENERIC }); return true; }
      if (!t.active) { json(res, 403, { error: "This account is switched off. Please contact the administrator." }); return true; }
      fails.delete("te:" + email);
      json(res, 200, { ok: true, password_changed: cred.password_changed }, { "Set-Cookie": cookieHeader(req, signToken("tutor", t.id), 8 * 3600, "tutor") });
      return true;
    }
    if (p === "/api/tutor/logout" && req.method === "POST") { json(res, 200, { ok: true }, { "Set-Cookie": cookieHeader(req, "", 0, "tutor") }); return true; }

    if (p.startsWith("/api/tutor/")) {
      const t = await tutorOf(req);
      if (!t) { json(res, 401, { error: "Please log in." }, { "Set-Cookie": cookieHeader(req, "", 0, "tutor") }); return true; }
      const url = new URL(req.url, "http://x");
      const mine = await tutorCourses(t.id);
      const myCourse = (id) => mine.find((x) => x.id === id);

      if (p === "/api/tutor/me" && req.method === "GET") {
        const [apps, stus, cred] = await Promise.all([sbRest("applications?select=id,course_id&status=eq.Approved"), sbRest("students?select=application_id"), sbRest(`tutor_credentials?select=password_changed&tutor_id=eq.${t.id}`)]);
        const enrolled = new Set((stus || []).map((s) => s.application_id));
        json(res, 200, {
          name: t.full_name, email: t.email, phone: t.phone, password_changed: !!(first(cred) || {}).password_changed,
          courses: mine.map((cr) => ({ id: cr.id, name: cr.name, students: (apps || []).filter((x) => x.course_id === cr.id && enrolled.has(x.id)).length })),
        });
        return true;
      }
      if (p === "/api/tutor/students" && req.method === "GET") {
        const cid = url.searchParams.get("course_id") || "";
        if (!myCourse(cid)) { json(res, 403, { error: "That class is not assigned to you." }); return true; }
        const [apps, stus] = await Promise.all([sbRest(`applications?select=id,full_name,study_mode&status=eq.Approved&course_id=eq.${cid}`), sbRest("students?select=reg_no,application_id")]);
        const list = (apps || []).map((x) => { const s = (stus || []).find((y) => y.application_id === x.id); return s ? { name: x.full_name, reg_no: s.reg_no, study_mode: x.study_mode } : null; }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
        json(res, 200, { students: list });
        return true;
      }
      if (p === "/api/tutor/announce" && req.method === "POST") {
        let body; try { body = await readBody(req, 10_000); } catch (e) { json(res, 400, { error: String(e.message) }); return true; }
        const ids = [...new Set((Array.isArray(body.course_ids) ? body.course_ids : [body.course_id]).filter(Boolean))];
        if (!ids.length) { json(res, 400, { error: "Choose at least one class." }); return true; }
        if (ids.some((x) => !myCourse(x))) { json(res, 403, { error: "One of those classes is not assigned to you." }); return true; }
        const title = clean(body.title, 120), text = clean(body.body, 2000);
        if (!title) { json(res, 400, { error: "Please enter a title." }); return true; }
        const link = okLink(req, body.link); if (link === null) { json(res, 400, { error: "That link is not allowed." }); return true; }
        await sbRest("class_announcements", { method: "POST", body: JSON.stringify(ids.map((course_id) => ({ course_id, author_type: "tutor", tutor_id: t.id, author_name: t.full_name, title, body: text || null, link: link || null }))), headers: { Prefer: "return=minimal" } });
        json(res, 200, { ok: true, classes: ids.length });
        return true;
      }
      if (p === "/api/tutor/announcements" && req.method === "GET") {
        const rows = (await sbRest(`class_announcements?select=id,course_id,title,body,link,created_at&tutor_id=eq.${t.id}&order=created_at.desc&limit=20`)) || [];
        json(res, 200, { items: rows.map((r) => ({ ...r, course: (myCourse(r.course_id) || {}).name || "" })) });
        return true;
      }
      if (p === "/api/tutor/room" && req.method === "POST") {
        let body; try { body = await readBody(req, 5_000); } catch (e) { json(res, 400, { error: String(e.message) }); return true; }
        const ids = [...new Set((Array.isArray(body.course_ids) ? body.course_ids : [body.course_id]).filter(Boolean))];
        if (!ids.length) { json(res, 400, { error: "Choose at least one class for this link." }); return true; }
        if (ids.some((x) => !myCourse(x))) { json(res, 403, { error: "One of those classes is not assigned to you." }); return true; }
        const mode = ["video", "audio", "text"].includes(body.mode) ? body.mode : null;
        const title = clean(body.title, 100) || "Online class";
        if (!mode) { json(res, 400, { error: "Choose video, audio or text." }); return true; }
        const active = ((await sbRest(`class_rooms?select=id,expires_at&tutor_id=eq.${t.id}&ended_at=is.null`)) || []).filter((r) => Date.parse(r.expires_at) > Date.now());
        if (active.length >= 5) { json(res, 400, { error: "You already have 5 active class links. End one first." }); return true; }
        const id = crypto.randomBytes(12).toString("base64url");
        const expires = new Date(Date.now() + 3 * 3600_000).toISOString();
        const row = { id, tutor_id: t.id, course_id: ids[0], title, mode, expires_at: expires };
        try { await sbRest("class_rooms", { method: "POST", body: JSON.stringify({ ...row, course_ids: ids }), headers: { Prefer: "return=minimal" } }); }
        catch (e) {
          if (!/course_ids/.test(String(e.message)) || ids.length > 1) { json(res, 500, { error: ids.length > 1 && /course_ids/.test(String(e.message)) ? "To share one link with several classes, run classroom-update.sql in Supabase first." : "Could not create the class link." }); return true; }
          await sbRest("class_rooms", { method: "POST", body: JSON.stringify(row), headers: { Prefer: "return=minimal" } });   // older database: single class only
        }
        json(res, 200, { id, mode, title, expires_at: expires, url: `${siteUrl(req)}/classroom.html?room=${id}` });
        return true;
      }
      if (p === "/api/tutor/rooms" && req.method === "GET") {
        const rows = (await sbRest(`class_rooms?select=*&tutor_id=eq.${t.id}&ended_at=is.null&order=created_at.desc`)) || [];
        json(res, 200, { rooms: rows.filter((r) => Date.parse(r.expires_at) > Date.now()).map((r) => ({ id: r.id, title: r.title, mode: r.mode, course: roomCourses(r).map((x) => (myCourse(x) || {}).name).filter(Boolean).join(", "), course_ids: roomCourses(r), expires_at: r.expires_at, url: `${siteUrl(req)}/classroom.html?room=${r.id}` })) });
        return true;
      }
      if (p === "/api/tutor/room/end" && req.method === "POST") {
        let body; try { body = await readBody(req, 2_000); } catch (e) { json(res, 400, { error: String(e.message) }); return true; }
        const r = first(await sbRest(`class_rooms?select=id,tutor_id&id=eq.${q(String(body.room_id || ""))}`));
        if (!r || r.tutor_id !== t.id) { json(res, 404, { error: "Class link not found." }); return true; }
        if (c.rooms) c.rooms.end(r.id, "The lecturer ended the class.");
        await sbRest(`class_rooms?id=eq.${q(r.id)}`, { method: "PATCH", body: JSON.stringify({ ended_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } });
        json(res, 200, { ok: true });
        return true;
      }
      if (p === "/api/tutor/password" && req.method === "POST") {
        let body; try { body = await readBody(req, 5_000); } catch (e) { json(res, 400, { error: String(e.message) }); return true; }
        const cur = String(body.current || ""), nw = String(body.new || "");
        if (nw.length < 8 || nw.length > 100) { json(res, 400, { error: "New password must be at least 8 characters." }); return true; }
        if (nw === cur) { json(res, 400, { error: "New password must be different from the current one." }); return true; }
        if (failCount("tp:" + t.id) >= 5) { json(res, 429, { error: "Too many attempts. Try again in 15 minutes." }); return true; }
        const cred = first(await sbRest(`tutor_credentials?select=password_hash&tutor_id=eq.${t.id}`));
        if (!cred || !verifyPassword(cur, cred.password_hash)) { addFail("tp:" + t.id); json(res, 400, { error: "Current password is incorrect." }); return true; }
        await sbRest(`tutor_credentials?tutor_id=eq.${t.id}`, { method: "PATCH", body: JSON.stringify({ password_hash: hashPassword(nw), password_changed: true, updated_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } });
        json(res, 200, { ok: true });
        return true;
      }
      json(res, 404, { error: "Not found" });
      return true;
    }

    // ------------------------------------------------------------------ ADMIN: tutors
    if (p === "/api/admin/tutor" && req.method === "POST") {
      const auth = await c.requireAdmin(req.headers.authorization);
      if (auth.error) { json(res, auth.status, { error: auth.error }); return true; }
      let body; try { body = await readBody(req, 10_000); } catch (e) { json(res, 400, { error: String(e.message) }); return true; }
      const courseIds = (Array.isArray(body.course_ids) ? body.course_ids : []).filter((x) => UUID.test(String(x)));
      const setCourses = async (tid) => {
        await sbRest(`tutor_courses?tutor_id=eq.${tid}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
        if (courseIds.length) await sbRest("tutor_courses", { method: "POST", body: JSON.stringify(courseIds.map((course_id) => ({ tutor_id: tid, course_id }))), headers: { Prefer: "return=minimal" } });
      };
      const mailLogin = async (tutor, pw, isNew) => {
        const s = await c.getSettings();
        const url = siteUrl(req) + "/tutor-login.html";
        const html = c.layout(isNew ? "Your BIPS tutor account" : "Your BIPS tutor password was reset",
          `<p>Dear ${esc(tutor.full_name)},</p><p>${isNew ? "A tutor account has been created for you on the BIPS website." : "Your password has been reset by the administrator."} You can select your class, send announcements and run online classes from the Tutor Portal.</p>
           <p style="background:#fff7e0;border-left:4px solid #E8A317;padding:12px 14px;margin:16px 0">Email: <b>${esc(tutor.email)}</b><br>Temporary password: <b style="font-size:18px;letter-spacing:1px">${esc(pw)}</b></p>
           <p style="margin:18px 0"><a href="${esc(url)}" style="background:#E8A317;color:#0B2A5B;text-decoration:none;font-weight:bold;padding:11px 20px;border-radius:8px;display:inline-block">Log in to the Tutor Portal</a></p>
           <p style="font-size:13px;color:#5b6682">Please change your password after your first login.</p>`, s);
        return c.sendMail(tutor.email, "BIPS Tutor Portal login", html, s.email);
      };

      if (body.action === "create") {
        const name = clean(body.full_name, 120), email = clean(body.email, 200).toLowerCase();
        if (!name || !/^[^\s@,()]+@[^\s@,()]+\.[^\s@,()]+$/.test(email)) { json(res, 400, { error: "Enter the tutor's name and a valid email." }); return true; }
        if (first(await sbRest(`tutors?select=id&email=eq.${q(email)}`))) { json(res, 400, { error: "A tutor with this email already exists." }); return true; }
        const tutor = first(await sbRest("tutors", { method: "POST", body: JSON.stringify({ full_name: name, email, phone: clean(body.phone, 40) || null, active: true }), headers: { Prefer: "return=representation" } }));
        const pw = tempPassword();
        await sbRest("tutor_credentials", { method: "POST", body: JSON.stringify({ tutor_id: tutor.id, password_hash: hashPassword(pw) }), headers: { Prefer: "return=minimal" } });
        await setCourses(tutor.id);
        const r = await mailLogin(tutor, pw, true);
        json(res, 200, { ok: true, id: tutor.id, temp_password: pw, sent: r.ok, reason: r.reason });
        return true;
      }
      const tid = String(body.id || "");
      if (!UUID.test(tid)) { json(res, 400, { error: "invalid id" }); return true; }
      const tutor = first(await sbRest(`tutors?select=*&id=eq.${tid}`));
      if (!tutor) { json(res, 404, { error: "Tutor not found" }); return true; }
      if (body.action === "update") {
        await sbRest(`tutors?id=eq.${tid}`, { method: "PATCH", body: JSON.stringify({ full_name: clean(body.full_name, 120) || tutor.full_name, phone: clean(body.phone, 40) || null, active: body.active !== false }), headers: { Prefer: "return=minimal" } });
        await setCourses(tid);
        json(res, 200, { ok: true }); return true;
      }
      if (body.action === "reset_password") {
        const pw = tempPassword();
        await sbRest(`tutor_credentials?tutor_id=eq.${tid}`, { method: "PATCH", body: JSON.stringify({ password_hash: hashPassword(pw), password_changed: false, updated_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } });
        const r = await mailLogin(tutor, pw, false);
        json(res, 200, { ok: true, temp_password: pw, sent: r.ok, reason: r.reason }); return true;
      }
      json(res, 400, { error: "Unknown action" });
      return true;
    }
    return false;
  }
  return { handle };
};
