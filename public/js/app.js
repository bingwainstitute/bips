/* BIPS shared helpers: Supabase client, header/footer, settings, course cards */
(function () {
  const C = window.BIPS_CONFIG || {};
  window.CONFIGURED = !!(C.SUPABASE_URL && !C.SUPABASE_URL.includes("YOUR-PROJECT") && C.SUPABASE_ANON_KEY && !C.SUPABASE_ANON_KEY.includes("YOUR-ANON"));
  window.sb = window.supabase.createClient(
    CONFIGURED ? C.SUPABASE_URL : "https://placeholder.supabase.co",
    CONFIGURED ? C.SUPABASE_ANON_KEY : "placeholder"
  );


  // Calls the Render backend (server.js) to send emails. Same {data, error} shape as before.
  window.sendEmail = async (body) => {
    try {
      const { data: { session } } = await sb.auth.getSession();
      const r = await fetch("/api/send-email", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(session ? { Authorization: "Bearer " + session.access_token } : {}) },
        body: JSON.stringify(body),
      });
      const data = await r.json().catch(() => ({}));
      return r.ok ? { data, error: null } : { data, error: new Error(data.reason || data.error || "HTTP " + r.status) };
    } catch (e) { return { data: null, error: e }; }
  };


  // Picks an icon that matches a department's area of study (works for departments added later too).
  window.deptIcon = (name = "", slug = "") => {
    const t = (name + " " + slug).toLowerCase();
    const map = [
      [/mass comm|media|journal|broadcast|film|photo|radio|\btv\b|public relation/, "🎙️"],
      [/informat|\bict\b|computer|software|program|coding|web|network|cyber|data|digital/, "💻"],
      [/agri|farm|crop|livestock|horticult|agribusiness/, "🌾"],
      [/business|manage|account|finance|market|sales|entrepreneur|procure|supply|office|secretar|admin/, "📊"],
      [/health|nurs|medic|clinic|pharm|care|first aid|community health/, "🩺"],
      [/engineer|electr|mechanic|plumb|weld|solar|motor|automotive|construct|building|civil|technic/, "🛠️"],
      [/hospitality|hotel|catering|cook|food|tourism|travel|culinary|baking|bakery|chef/, "🍽️"],
      [/beauty|hair|salon|cosmet|barber|makeup|nail/, "💇"],
      [/fashion|tailor|garment|textile|design|dress|fabric/, "🧵"],
      [/art|graphic|creative|music|dance|drama|theatre/, "🎨"],
      [/educat|teach|early child|ecde|child|tutor|language|english|french|swahili/, "📚"],
      [/law|legal|paralegal|human rights|security|police|criminolog/, "⚖️"],
      [/social|counsel|psycholog|youth|gender|development|ngo|project/, "🤝"],
      [/driving|transport|logistic|aviation|cargo|clearing/, "🚚"],
      [/short|professional|skills|certificate|vocation/, "🎓"],
    ];
    for (const [re, ico] of map) if (re.test(t)) return ico;
    return "🎓";
  };

  window.$ = (s, r = document) => r.querySelector(s);
  window.$$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  window.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  window.money = (n) => (n === null || n === undefined || n === "" ? null : "KES " + Number(n).toLocaleString("en-KE"));
  window.fmtDate = (d, time) => {
    if (!d) return "";
    const o = { day: "numeric", month: "short", year: "numeric" };
    if (time) { o.hour = "2-digit"; o.minute = "2-digit"; }
    return new Date(d).toLocaleString("en-KE", o);
  };
  window.lines = (t) => String(t || "").split("\n").map((x) => x.trim()).filter(Boolean);

  window.toast = (msg, type = "") => {
    let box = $("#toasts");
    if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
    const t = document.createElement("div");
    t.className = "toast " + type; t.textContent = msg; box.appendChild(t);
    setTimeout(() => t.remove(), type === "err" ? 6500 : 4000);
  };
  window.loadingHTML = (m = "Loading…") => `<div class="loading"><div class="spinner"></div>${esc(m)}</div>`;

  window.KENYA_COUNTIES = ["Baringo","Bomet","Bungoma","Busia","Elgeyo-Marakwet","Embu","Garissa","Homa Bay","Isiolo","Kajiado","Kakamega","Kericho","Kiambu","Kilifi","Kirinyaga","Kisii","Kisumu","Kitui","Kwale","Laikipia","Lamu","Machakos","Makueni","Mandera","Marsabit","Meru","Migori","Mombasa","Murang'a","Nairobi","Nakuru","Nandi","Narok","Nyamira","Nyandarua","Nyeri","Samburu","Siaya","Taita-Taveta","Tana River","Tharaka-Nithi","Trans Nzoia","Turkana","Uasin Gishu","Vihiga","Wajir","West Pokot","Other (outside Kenya)"];

  // ---------- settings ----------
  let _settings = null;
  window.getSettings = async () => {
    if (_settings) return _settings;
    _settings = {};
    if (!CONFIGURED) return _settings;
    try {
      const { data } = await sb.from("site_settings").select("key,value");
      (data || []).forEach((r) => (_settings[r.key] = r.value || ""));
    } catch (e) { console.warn(e); }
    return _settings;
  };

  const NAV = [
    ["index.html", "Home"], ["about.html", "About"], ["courses.html", "Courses"],
    ["admissions.html", "Admissions"], ["departments.html", "Departments"],
    ["fees.html", "Fees"], ["news.html", "News"], ["contact.html", "Contact"], ["status.html", "Check Status"],
  ];


  // ---------- scrolling notice bar (editable in Admin > Settings) ----------
  window.TICKER_DEFAULT = "Application Ongoing, Apply now through our website";
  function ticker(s) {
    const text = s.ticker_text === undefined ? window.TICKER_DEFAULT : String(s.ticker_text || "");
    const msgs = text.split(/\r?\n/).map((m) => m.trim()).filter(Boolean);
    if (!msgs.length || s.ticker_enabled === "off") return "";
    const link = s.ticker_link === undefined ? "apply.html" : String(s.ticker_link || "").trim();
    const okLink = /^(https?:\/\/|[a-z0-9_\-.\/]+\.html)([?#][^\s"'<>]*)?$/i.test(link) ? link : "";
    // repeat the messages until one group is wider than a big screen, so the loop has no gaps
    const unit = msgs.join("  ◆  ");
    const reps = Math.max(1, Math.ceil(220 / unit.length));
    const group = Array.from({ length: reps }, () => msgs.map((m) => `<span class="item">${esc(m)}</span><span class="sep">◆</span>`).join("")).join("");
    const secs = Math.max(20, Math.round(unit.length * reps * 0.2));
    const inner = `<div class="ticker-track" style="animation-duration:${secs}s"><span class="grp">${group}</span><span class="grp dup" aria-hidden="true">${group}</span></div>`;
    return `<div class="ticker" role="status" aria-label="Notice"><span class="ticker-label"><i></i>Live</span>
      <div class="ticker-view">${okLink ? `<a href="${esc(okLink)}"${/^https?:/i.test(okLink) ? ' target="_blank" rel="noopener"' : ""}>${inner}</a>` : inner}</div></div>`;
  }

  function header(active, s) {
    return `
    <div class="topbar"><div class="container">
      <span class="gold">Learn · Skill · Excel</span>
      <span>
        <a href="student-login.html" class="stu-link">🎓 Student Login</a> &nbsp;·&nbsp;
        ${s.phone ? `<a href="tel:${esc(s.phone.replace(/\s/g, ""))}">📞 ${esc(s.phone)}</a> &nbsp;·&nbsp; ` : ""}
        ${s.email ? `<a href="mailto:${esc(s.email)}">✉ ${esc(s.email)}</a>` : ""}
      </span>
    </div></div>
    <header class="site-header"><div class="container nav">
      <a class="brand" href="index.html"><img src="assets/logo.png" alt="BIPS logo">
        <span><b>Bingwa Institute</b><small>of Professional Studies</small></span></a>
      <button class="burger" aria-label="Menu" onclick="document.getElementById('menu').classList.toggle('open')">☰</button>
      <ul class="menu" id="menu">
        ${NAV.map(([h, t]) => `<li><a href="${h}" class="${active === h ? "active" : ""}">${t}</a></li>`).join("")}
        <li><a class="btn btn-gold btn-sm" href="apply.html">Apply Now</a></li>
      </ul>
    </div></header>
    ${ticker(s)}`;
  }


  const ICONS = {
    facebook: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" stroke="none"/></svg>',
    twitter: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>',
    youtube: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>',
    tiktok: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/></svg>',
  };

  function footer(s) {
    const soc = [["facebook", "Facebook"], ["instagram", "Instagram"], ["twitter", "X / Twitter"], ["tiktok", "TikTok"], ["youtube", "YouTube"]]
      .filter(([k]) => /^https?:\/\//i.test(s[k] || ""))
      .map(([k, n]) => `<a href="${esc(s[k])}" target="_blank" rel="noopener" aria-label="${n}" title="${n}">${ICONS[k]}</a>`).join("");
    return `
    <footer class="site-footer"><div class="container">
      <div class="cols">
        <div>
          <div class="foot-brand"><img src="assets/logo.png" alt="BIPS"><span><b>Bingwa Institute<br>of Professional Studies</b><small>Kuwa Bingwa – Become a Champion</small></span></div>
          <p>Learn. Skill. Excel.</p>
          <span class="promise">Your Future, Our Priority.</span>
          ${soc ? `<div class="socials">${soc}</div>` : ""}
        </div>
        <div><h4>Quick Links</h4><ul>
          ${NAV.map(([h, t]) => `<li><a href="${h}">${t}</a></li>`).join("")}
          <li><a href="apply.html">Apply Online</a></li></ul></div>
        <div><h4>Contact Us</h4><ul>
          ${s.phone ? `<li>📞 <a href="tel:${esc(s.phone.replace(/\s/g, ""))}">${esc(s.phone)}</a></li>` : ""}
          ${s.email ? `<li>✉ <a href="mailto:${esc(s.email)}">${esc(s.email)}</a></li>` : ""}
          ${/^https?:\/\//i.test(s.website || "") ? `<li>🌐 <a href="${esc(s.website)}" target="_blank" rel="noopener">${esc(s.website.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, ""))}</a></li>` : ""}
          ${s.address ? `<li>📍 ${esc(s.address)}</li>` : ""}
          ${s.office_hours ? `<li>🕘 ${esc(s.office_hours)}</li>` : ""}
        </ul></div>
      </div>
      <div class="copy">© ${new Date().getFullYear()} Bingwa Institute of Professional Studies (BIPS). All rights reserved.
        <a href="student-login.html" style="margin-left:8px">Student Login</a> <a href="admin.html" style="opacity:.45;margin-left:8px">Staff</a></div>
    </div></footer>
    ${s.whatsapp ? `<a class="wa" id="waBtn" target="_blank" rel="noopener" href="https://wa.me/${esc(s.whatsapp.replace(/\D/g, ""))}">💬 WhatsApp</a>` : ""}`;
  }

  window.pageInit = async (active) => {
    const s = await getSettings();
    $("#site-header").innerHTML = header(active, s);
    $("#site-footer").innerHTML = footer(s);
    const wa = $("#waBtn"); if (wa) wa.style.display = "block";
    $$("[data-setting]").forEach((el) => {
      const v = s[el.dataset.setting];
      if (v) el.textContent = v;
    });
    if (!CONFIGURED) {
      const b = document.createElement("div");
      b.className = "alert alert-err"; b.style.cssText = "margin:0;border-radius:0;text-align:center";
      b.innerHTML = "<b>Setup needed:</b> set SUPABASE_URL and SUPABASE_ANON_KEY on the server (see README).";
      document.body.prepend(b);
    }
    return s;
  };

  // ---------- course card ----------
  window.courseCard = (c, deptName) => {
    const fee = money(c.fee);
    return `
    <article class="card course-card">
      ${c.is_featured ? `<span class="badge badge-feat">★ Featured</span>` : ""}
      <div class="card-body">
        <span class="dept">${esc(deptName || "")}${c.subcategory ? " · " + esc(c.subcategory) : ""}</span>
        <h3>${esc(c.name)}</h3>
        <div><span class="badge ${c.level === "Short Course" ? "badge-short" : "badge-level"}">${esc(c.level)}</span></div>
        <p class="desc">${esc(c.description || "")}</p>
        <div class="meta">
          <span>⏱ <b>${esc(c.duration || "Duration to be confirmed")}</b></span>
        </div>
        <div class="meta"><span>📋 ${esc(c.entry_requirements || "Open to all interested learners")}</span></div>
        <div class="fee">${fee ? esc(fee) : "Fee to be confirmed"} ${fee ? "<small>tuition</small>" : ""}</div>
        <a class="btn btn-gold btn-sm" href="apply.html?course=${encodeURIComponent(c.id)}">Apply Now</a>
      </div>
    </article>`;
  };
})();
