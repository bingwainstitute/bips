// BIPS web server for Render (Web Service). Zero dependencies – Node 18+.
//  - serves the website from /public
//  - GET  /js/config.js     -> built from env vars (no keys committed to git)
//  - GET  /health           -> Render health check
//  - POST /api/send-email   -> application confirmation + status emails (via Resend)
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const env = (k, d = "") => (process.env[k] || d).trim();
const SUPABASE_URL = () => env("SUPABASE_URL").replace(/\/+$/, "");
const ANON = () => env("SUPABASE_ANON_KEY");
const SERVICE = () => env("SUPABASE_SERVICE_ROLE_KEY"); // server-side ONLY

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "SAMEORIGIN",
    ...headers,
  });
  res.end(body);
}
const json = (res, status, obj, extra = {}) => send(res, status, JSON.stringify(obj), { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra });

// ---------- Supabase REST helpers (server side) ----------
async function sbRest(pathAndQuery, opts = {}) {
  const key = SERVICE();
  const r = await fetch(`${SUPABASE_URL()}/rest/v1/${pathAndQuery}`, {
    ...opts,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const first = (rows) => (Array.isArray(rows) && rows.length ? rows[0] : null);

async function getSettings() {
  const rows = (await sbRest("site_settings?select=key,value")) || [];
  const s = {};
  rows.forEach((r) => (s[r.key] = r.value || ""));
  return s;
}

async function requireAdmin(authHeader) {
  const token = (authHeader || "").replace(/^Bearer\s+/i, "");
  if (!token) return { status: 401, error: "Unauthorized" };
  const r = await fetch(`${SUPABASE_URL()}/auth/v1/user`, { headers: { apikey: ANON(), Authorization: `Bearer ${token}` } });
  if (!r.ok) return { status: 401, error: "Unauthorized" };
  const user = await r.json();
  if (!user?.id || !/^[0-9a-f-]{36}$/i.test(user.id)) return { status: 401, error: "Unauthorized" };
  const adm = first(await sbRest(`admin_users?select=user_id&user_id=eq.${user.id}`));
  if (!adm) return { status: 403, error: "Forbidden" };
  return { user };
}


// ---------- students: passwords, sessions ----------
const normId = (v) => String(v || "").replace(/\s+/g, "");           // ID/passport used as first password
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return `s1$${salt.toString("base64")}$${h.toString("base64")}`;
}
function verifyPassword(pw, stored) {
  try {
    const [v, saltB64, hashB64] = String(stored).split("$");
    if (v !== "s1") return false;
    const want = Buffer.from(hashB64, "base64");
    const got = crypto.scryptSync(pw, Buffer.from(saltB64, "base64"), want.length);
    return crypto.timingSafeEqual(got, want);
  } catch { return false; }
}
const DUMMY_HASH = hashPassword("dummy-password-for-timing");
const SESSION_SECRET = () => env("SESSION_SECRET") || crypto.createHash("sha256").update("bips-session|" + SERVICE()).digest("hex");
const COOKIES = { student: "bips_student", tutor: "bips_tutor" };
function signToken(role, id, ttlMs = 8 * 3600_000) {
  const payload = `${role}.${id}.${Date.now() + ttlMs}`;
  const sig = crypto.createHmac("sha256", SESSION_SECRET()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
function readToken(req, role) {
  const name = COOKIES[role];
  const m = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(name + "="));
  if (!m) return null;
  const tok = decodeURIComponent(m.slice(name.length + 1));
  const i = tok.lastIndexOf(".");
  if (i < 0) return null;
  const payload = tok.slice(0, i), sig = tok.slice(i + 1);
  const want = crypto.createHmac("sha256", SESSION_SECRET()).update(payload).digest("base64url");
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  const [r, id, exp] = payload.split(".");
  if (r !== role || !/^[0-9a-f-]{36}$/i.test(id) || Number(exp) < Date.now()) return null;
  return id;
}
const isHttps = (req) => req.headers["x-forwarded-proto"] === "https" || !!req.socket.encrypted;
const cookieHeader = (req, value, maxAge, role = "student") =>
  `${COOKIES[role]}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? "; Secure" : ""}`;
const siteUrl = (req) => (env("SITE_URL") || `${isHttps(req) ? "https" : "http"}://${req.headers.host}`).replace(/\/+$/, "");

// login attempt limiter: 5 wrong passwords per registration number / 25 per IP, per 15 minutes
const fails = new Map();
function failCount(key, windowMs = 15 * 60_000) {
  const now = Date.now(); const arr = (fails.get(key) || []).filter((t) => now - t < windowMs); fails.set(key, arr); return arr.length;
}
const addFail = (key) => { const a = fails.get(key) || []; a.push(Date.now()); fails.set(key, a); if (fails.size > 10000) fails.clear(); };

// ---------- email ----------
function layout(title, bodyHtml, s) {
  return `<div style="font-family:Arial,Helvetica,sans-serif;background:#f4f6fa;padding:24px">
  <div style="max-width:580px;margin:auto;background:#fff;border-radius:10px;overflow:hidden;border:1px solid #e3e8f0">
    <div style="background:#0B2A5B;color:#fff;padding:20px 24px">
      <div style="font-size:18px;font-weight:bold">Bingwa Institute of Professional Studies</div>
      <div style="color:#E8A317;font-size:13px;margin-top:2px">Kuwa Bingwa – Become a Champion</div>
    </div>
    <div style="padding:24px;color:#1b2540;line-height:1.55;font-size:15px">
      <h2 style="margin:0 0 12px;color:#0B2A5B;font-size:20px">${esc(title)}</h2>${bodyHtml}
    </div>
    <div style="background:#f4f6fa;padding:16px 24px;font-size:12px;color:#5b6682">
      ${esc(s.phone || "")} ${s.phone && s.email ? "·" : ""} ${esc(s.email || "")}<br>${esc(s.address || "")}<br>
      <b>Your Future, Our Priority.</b>
    </div></div></div>`;
}

async function sendMail(to, subject, html, replyTo) {
  const key = env("RESEND_API_KEY");
  if (!key) return { ok: false, reason: "RESEND_API_KEY is not set on the server" };
  const from = env("MAIL_FROM") || "BIPS <onboarding@resend.dev>";
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!r.ok) return { ok: false, reason: await r.text() };
  return { ok: true };
}

async function handleSendEmail(req, res, body) {
  if (!SUPABASE_URL() || !SERVICE()) return json(res, 500, { error: "Server is missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" });
  const s = await getSettings();

  if (body.type === "confirmation") {
    const ref = String(body.reference_number || "").toUpperCase();
    const email = String(body.email || "").toLowerCase();
    if (!/^[A-Z0-9-]{4,40}$/.test(ref) || !/^[^\s@,()]+@[^\s@,()]+\.[^\s@,()]+$/.test(email)) return json(res, 400, { sent: false, reason: "invalid input" });
    const a = first(await sbRest(`applications?select=*&reference_number=eq.${encodeURIComponent(ref)}&email=eq.${encodeURIComponent(email)}`));
    if (!a) return json(res, 404, { sent: false, reason: "not found" });
    if (a.confirmation_sent) return json(res, 200, { sent: false, reason: "already sent" });
    const html = layout("We have received your application",
      `<p>Dear ${esc(a.full_name)},</p>
       <p>Thank you for applying to BIPS. Your application for <b>${esc(a.course_name)}</b> was received successfully.</p>
       <p style="background:#fff7e0;border-left:4px solid #E8A317;padding:12px 14px;margin:16px 0">
         Your reference number<br><b style="font-size:20px;color:#0B2A5B;letter-spacing:1px">${esc(a.reference_number)}</b></p>
       <p>Keep this number safe. You can track your application any time on our website using this reference number and your email address.</p>
       <p>Our admissions team will review your application and contact you.</p>`, s);
    const r = await sendMail(a.email, `BIPS application received – ${a.reference_number}`, html, s.email);
    if (r.ok) await sbRest(`applications?id=eq.${a.id}`, { method: "PATCH", body: JSON.stringify({ confirmation_sent: true }), headers: { Prefer: "return=minimal" } });
    return json(res, 200, { sent: r.ok, reason: r.reason });
  }

  if (body.type === "status") {
    const auth = await requireAdmin(req.headers.authorization);
    if (auth.error) return json(res, auth.status, { error: auth.error });
    const id = String(body.application_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json(res, 400, { error: "invalid application_id" });
    const a = first(await sbRest(`applications?select=*&id=eq.${id}`));
    if (!a) return json(res, 404, { error: "Application not found" });

    const colors = { Approved: "#1a7f37", Rejected: "#b42318", "Under Review": "#b7791f", Pending: "#5b6682" };
    const intro = {
      Approved: "Congratulations! We are pleased to inform you that your application has been <b>approved</b>.",
      Rejected: "Thank you for your interest in BIPS. After review, we are unable to offer you admission for this course at this time.",
      "Under Review": "Your application is now <b>under review</b> by our admissions team.",
      Pending: "Your application status has been updated.",
    };
    const comment = a.admin_comments
      ? `<div style="background:#f4f6fa;border-radius:8px;padding:12px 14px;margin:16px 0"><b>Message from admissions:</b><br>${esc(a.admin_comments).replace(/\n/g, "<br>")}</div>` : "";
    const html = layout(`Application ${a.status}`,
      `<p>Dear ${esc(a.full_name)},</p><p>${intro[a.status] || intro.Pending}</p>
       <p>Course: <b>${esc(a.course_name)}</b><br>Reference: <b>${esc(a.reference_number)}</b><br>
       Status: <b style="color:${colors[a.status] || "#0B2A5B"}">${esc(a.status)}</b></p>${comment}
       <p>You can check your status any time on our website using your reference number and email.</p>`, s);
    const r = await sendMail(a.email, `BIPS application ${a.status} – ${a.reference_number}`, html, s.email);
    return json(res, 200, { sent: r.ok, reason: r.reason });
  }

  if (body.type === "admit") {
    const auth = await requireAdmin(req.headers.authorization);
    if (auth.error) return json(res, auth.status, { error: auth.error });
    const id = String(body.application_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json(res, 400, { error: "invalid application_id" });
    const a = first(await sbRest(`applications?select=*&id=eq.${id}`));
    if (!a) return json(res, 404, { error: "Application not found" });
    if (a.status !== "Approved") return json(res, 400, { error: "Application is not approved" });
    const idnum = normId(a.id_number);
    if (idnum.length < 5) return json(res, 400, { error: "This application has no ID/passport number, so a login cannot be created." });

    let st = first(await sbRest(`students?select=*&application_id=eq.${id}`));
    let created = false, reset = false;
    if (!st) {
      const year = new Date().getFullYear();
      const reg = await sbRest("rpc/next_reg_no", { method: "POST", body: JSON.stringify({ p_year: year }) });
      st = first(await sbRest("students", { method: "POST", body: JSON.stringify({ application_id: id, reg_no: reg }), headers: { Prefer: "return=representation" } }));
      await sbRest("student_credentials", { method: "POST", body: JSON.stringify({ student_id: st.id, password_hash: hashPassword(idnum) }), headers: { Prefer: "return=minimal" } });
      created = true;
    } else if (body.reset_password === true) {
      await sbRest(`student_credentials?student_id=eq.${st.id}`, { method: "PATCH", body: JSON.stringify({ password_hash: hashPassword(idnum), password_changed: false, updated_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } });
      reset = true;
    }

    let sent = false, reason;
    if (body.notify !== false) {
      const url = siteUrl(req) + "/student-login.html";
      const comment = a.admin_comments
        ? `<div style="background:#f4f6fa;border-radius:8px;padding:12px 14px;margin:16px 0"><b>Message from admissions:</b><br>${esc(a.admin_comments).replace(/\n/g, "<br>")}</div>` : "";
      const html = layout("Congratulations – you are admitted",
        `<p>Dear ${esc(a.full_name)},</p>
         <p>We are pleased to inform you that your application for <b>${esc(a.course_name)}</b> has been <b style="color:#1a7f37">approved</b>. Welcome to BIPS!</p>
         <p style="background:#fff7e0;border-left:4px solid #E8A317;padding:12px 14px;margin:16px 0">
           Your registration number<br><b style="font-size:22px;color:#0B2A5B;letter-spacing:1px">${esc(st.reg_no)}</b></p>
         <p><b>Student portal login</b><br>
            Username: your registration number <b>${esc(st.reg_no)}</b><br>
            Password: the <b>ID / passport number</b> you entered in your application${reset || created ? "" : " (unless you have changed it)"}.</p>
         <p style="margin:18px 0"><a href="${esc(url)}" style="background:#E8A317;color:#0B2A5B;text-decoration:none;font-weight:bold;padding:11px 20px;border-radius:8px;display:inline-block">Log in to the Student Portal</a></p>
         <p style="font-size:13px;color:#5b6682">For your security, please change your password after your first login. Keep your registration number safe, you will use it throughout your studies.</p>${comment}`, s);
      const r = await sendMail(a.email, `BIPS admission – your registration number ${st.reg_no}`, html, s.email);
      sent = r.ok; reason = r.reason;
    }
    return json(res, 200, { reg_no: st.reg_no, created, reset, sent, reason });
  }
  return json(res, 400, { error: "Unknown type" });
}


// ---------- student portal API ----------
const GENERIC_LOGIN_ERR = "Invalid registration number or password.";
async function studentContext(sid) {
  const st = first(await sbRest(`students?select=id,reg_no,application_id&id=eq.${sid}`));
  if (!st) return null;
  const a = first(await sbRest(`applications?select=*&id=eq.${st.application_id}`));
  if (!a || a.status !== "Approved") return null;
  return { st, a };
}
async function handleStudent(req, res, p, ip) {
  // same-site only for state-changing requests
  if (req.method === "POST" && req.headers.origin) {
    try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, { error: "Forbidden" }); } catch { return json(res, 403, { error: "Forbidden" }); }
  }
  if (!SUPABASE_URL() || !SERVICE()) return json(res, 500, { error: "Server is missing Supabase settings" });

  if (p === "/api/student/login" && req.method === "POST") {
    let body; try { body = await readBody(req, 5_000); } catch (e) { return json(res, 400, { error: String(e.message) }); }
    const reg = String(body.reg_no || "").toUpperCase().replace(/[^A-Z0-9]/g, "");   // tolerate spaces / dashes
    const pw = String(body.password || "");
    if (!/^BIPS\d{8,12}$/.test(reg) || !pw || pw.length > 100) return json(res, 400, { error: GENERIC_LOGIN_ERR });
    if (failCount("r:" + reg) >= 5 || failCount("i:" + ip) >= 25) return json(res, 429, { error: "Too many failed attempts. Please try again in 15 minutes." });

    const st = first(await sbRest(`students?select=id,reg_no&reg_no=eq.${reg}`));
    const cred = st ? first(await sbRest(`student_credentials?select=password_hash,password_changed&student_id=eq.${st.id}`)) : null;
    const ok = verifyPassword(pw, cred ? cred.password_hash : DUMMY_HASH) || (pw !== normId(pw) && verifyPassword(normId(pw), cred ? cred.password_hash : DUMMY_HASH));
    if (!st || !cred || !ok) { addFail("r:" + reg); addFail("i:" + ip); return json(res, 401, { error: GENERIC_LOGIN_ERR }); }
    const ctx = await studentContext(st.id);
    if (!ctx) return json(res, 403, { error: "Your portal access is not active. Please contact the admissions office." });
    fails.delete("r:" + reg);
    return json(res, 200, { ok: true, password_changed: cred.password_changed }, { "Set-Cookie": cookieHeader(req, signToken("student", st.id), 8 * 3600) });
  }

  if (p === "/api/student/logout" && req.method === "POST") {
    return json(res, 200, { ok: true }, { "Set-Cookie": cookieHeader(req, "", 0) });
  }

  const sid = readToken(req, "student");
  if (!sid) return json(res, 401, { error: "Please log in." });
  const ctx = await studentContext(sid);
  if (!ctx) return json(res, 401, { error: "Please log in.", expired: true }, { "Set-Cookie": cookieHeader(req, "", 0) });

  if (p === "/api/student/me" && req.method === "GET") {
    const { st, a } = ctx;
    let course = null;
    if (a.course_id) {
      const c = first(await sbRest(`courses?select=name,duration,level,fee,department_id&id=eq.${a.course_id}`));
      if (c) {
        const d = c.department_id ? first(await sbRest(`departments?select=name&id=eq.${c.department_id}`)) : null;
        course = { name: c.name, duration: c.duration, level: c.level, fee: c.fee, department: d ? d.name : null };
      }
    }
    const cred = first(await sbRest(`student_credentials?select=password_changed&student_id=eq.${st.id}`));
    return json(res, 200, {
      reg_no: st.reg_no, full_name: a.full_name, email: a.email, phone: a.phone, reference_number: a.reference_number,
      course_name: a.course_name, study_mode: a.study_mode, course, admitted_on: a.reviewed_at || a.updated_at,
      admin_comments: a.admin_comments || "", password_changed: !!(cred && cred.password_changed),
    });
  }

  if (p === "/api/student/password" && req.method === "POST") {
    let body; try { body = await readBody(req, 5_000); } catch (e) { return json(res, 400, { error: String(e.message) }); }
    const cur = String(body.current || ""), nw = String(body.new || "");
    if (nw.length < 8 || nw.length > 100) return json(res, 400, { error: "New password must be at least 8 characters." });
    if (nw === cur) return json(res, 400, { error: "New password must be different from the current one." });
    if (failCount("p:" + ctx.st.id) >= 5) return json(res, 429, { error: "Too many attempts. Try again in 15 minutes." });
    const cred = first(await sbRest(`student_credentials?select=password_hash&student_id=eq.${ctx.st.id}`));
    if (!cred || !(verifyPassword(cur, cred.password_hash) || verifyPassword(normId(cur), cred.password_hash))) { addFail("p:" + ctx.st.id); return json(res, 400, { error: "Current password is incorrect." }); }
    await sbRest(`student_credentials?student_id=eq.${ctx.st.id}`, { method: "PATCH", body: JSON.stringify({ password_hash: hashPassword(nw), password_changed: true, updated_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } });
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: "Not found" });
}

// ---------- portal + classroom modules ----------
const ctx = { sbRest, first, json, readBody, readToken, signToken, cookieHeader, hashPassword, verifyPassword, DUMMY_HASH, failCount, addFail, fails, siteUrl, crypto, env, esc,
  SERVICE, SUPABASE_URL, studentContext, requireAdmin, getSettings, layout, sendMail };
ctx.rooms = require("./classroom.js")(ctx);
const portal = require("./portal.js")(ctx);

// ---------- tiny rate limiter (per IP, per minute) ----------
const hits = new Map();
function limited(ip, max = 20) {
  const now = Date.now(), w = 60_000;
  const arr = (hits.get(ip) || []).filter((t) => now - t < w);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > max;
}

function readBody(req, limit = 20_000) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on("data", (c) => { n += c.length; if (n > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || "{}")); } catch { reject(new Error("bad json")); } });
    req.on("error", reject);
  });
}

// ---------- static files ----------
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith("/")) rel += "index.html";
  if (rel === "") rel = "/index.html";
  let file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) && file !== PUBLIC) return send(res, 403, "Forbidden");
  if (!path.extname(file) && fs.existsSync(file + ".html")) file += ".html"; // /about -> about.html
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      return fs.readFile(path.join(PUBLIC, "index.html"), (e2, buf) =>
        send(res, 404, e2 ? "Not found" : buf, { "Content-Type": "text/html; charset=utf-8" }));
    }
    const ext = path.extname(file).toLowerCase();
    // html/js/css: browser must re-check on every load (so updates show immediately); images: cache 1 day
    const revalidate = [".html", ".js", ".css"].includes(ext);
    const cache = revalidate ? "no-cache" : "public, max-age=86400";
    const lastMod = st.mtime.toUTCString();
    if (revalidate && req.headers["if-modified-since"] && new Date(req.headers["if-modified-since"]) >= new Date(Math.floor(st.mtimeMs / 1000) * 1000)) {
      res.writeHead(304, { "Cache-Control": cache, "Last-Modified": lastMod }); return res.end();
    }
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream", "Content-Length": st.size, "Cache-Control": cache, "Last-Modified": lastMod,
      "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;

    if (p === "/health") return json(res, 200, { ok: true });

    if (p === "/js/config.js") {
      const cfg = { SUPABASE_URL: SUPABASE_URL() || "https://YOUR-PROJECT-REF.supabase.co", SUPABASE_ANON_KEY: ANON() || "YOUR-ANON-PUBLIC-KEY", SITE_NAME: env("SITE_NAME", "Bingwa Institute of Professional Studies") };
      return send(res, 200, `window.BIPS_CONFIG = ${JSON.stringify(cfg)};`, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" });
    }

    if (p === "/api/send-email") {
      if (req.method !== "POST") return json(res, 405, { error: "POST only" });
      const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
      if (limited(ip)) return json(res, 429, { error: "Too many requests, try again in a minute" });
      let body;
      try { body = await readBody(req); } catch (e) { return json(res, 400, { error: String(e.message) }); }
      return await handleSendEmail(req, res, body);
    }
    if (await ctx.rooms.handle(req, res, p)) return;
    if (await portal.handle(req, res, p)) return;
    if (p.startsWith("/api/student/")) {
      const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
      return await handleStudent(req, res, p, ip);
    }
    if (p.startsWith("/api/")) return json(res, 404, { error: "Not found" });

    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
    return serveStatic(req, res, p);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: "Server error" });
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`BIPS server listening on :${PORT}`));
ctx.rooms.restore().catch((e) => console.warn("LiveKit restore skipped:", e.message));
