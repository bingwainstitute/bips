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


  // Department icons: drawn SVGs (not emoji), so they look the same on every phone and computer.
  const DI = {
    media: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
    ict: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/><path d="m10 8-3 3 3 3"/><path d="m14 8 3 3-3 3"/>',
    business: '<path d="M3 3v18h18"/><path d="M7 16V9"/><path d="M12 16V5"/><path d="M17 16v-4"/>',
    health: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
    agri: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
    tech: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    food: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
    beauty: '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
    fashion: '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
    arts: '<circle cx="13.5" cy="6.5" r=".6" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".6" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".6" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".6" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
    edu: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    law: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
    cap: '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  };
  // Picks the icon that matches a department's area of study (works for departments added later too).
  window.deptKey = (name = "", slug = "") => {
    const t = (name + " " + slug).toLowerCase();
    const map = [
      [/health|nurs|medic|clinic|pharm|first aid|wellness|care\b/, "health"],
      [/mass comm|media|journal|broadcast|film|photograph|radio|\btv\b|public relation/, "media"],
      [/informat|\bict\b|computer|software|program|coding|\bweb\b|network|cyber|\bdata|digital/, "ict"],
      [/agri|farm|crop|livestock|horticult/, "agri"],
      [/hospitality|hotel|catering|cook|food|tourism|travel|culinary|bak(e|ery)|chef/, "food"],
      [/business|manage|account|financ|market|sales|entrepreneur|procure|supply|office|secretar|admin/, "business"],
      [/technical|vocational|engineer|electr|mechanic|plumb|weld|solar|motor|automotive|construct|building|civil|artisan|trade/, "tech"],
      [/beauty|hair|salon|cosmet|barber|makeup|nail/, "beauty"],
      [/fashion|tailor|garment|textile|dress|fabric|knit/, "fashion"],
      [/creative|\barts?\b|graphic|design|music|dance|drama|theatre|craft|animation/, "arts"],
      [/educat|teach|early child|ecde|tutor|language|english|french|swahili|literacy/, "edu"],
      [/\blaw\b|legal|paralegal|human rights|security|police|criminolog/, "law"],
      [/social|communit|counsel|psycholog|youth|gender|development|ngo|project/, "people"],
      [/driving|transport|logistic|aviation|cargo|clearing/, "truck"],
    ];
    for (const [re, k] of map) if (re.test(t)) return k;
    return "cap";
  };
  window.deptIcon = (name = "", slug = "") => {
    const key = window.deptKey(name, slug);
    return `<svg class="di" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DI[key]}</svg>`;
  };


  // Department picture. The four original departments keep their own photos exactly as before.
  // Any other department looks for assets/dept-<area>.jpg (e.g. dept-arts.jpg, dept-tech.jpg, dept-health.jpg).
  // Until that photo is added, a clean icon panel is shown instead.
  const DEPT_PHOTOS = { "mass-communication": "dept-media.jpg", "information-technology": "dept-ict.jpg", "business-management": "dept-business.jpg", "professional-short-courses": "dept-short.jpg" };
  window.deptImageHtml = (d, imgStyle = "") => {
    const file = DEPT_PHOTOS[d.slug] || `dept-${window.deptKey(d.name, d.slug)}.jpg`;
    const panel = `<div class="dept-media-icon" style="${imgStyle.replace(/object-fit:[^;]+;?/, "")}"><span class="dept-ico-big">${window.deptIcon(d.name, d.slug)}</span></div>`;
    return `<img src="assets/${file}" alt="${esc(d.name)}" loading="lazy" style="${imgStyle}" data-fallback="${esc(panel)}" onerror="this.onerror=null;this.outerHTML=this.dataset.fallback">`;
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
        ${s.whatsapp && s.whatsapp.replace(/\D/g, "") ? `<a class="wa-top" target="_blank" rel="noopener" href="https://wa.me/${esc(s.whatsapp.replace(/\D/g, ""))}" aria-label="Chat with us on WhatsApp" title="Chat with us on WhatsApp">${WA_SVG}</a> &nbsp;·&nbsp; ` : ""}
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


  const WA_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>';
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
          ${soc ? `<h4 class="follow">Follow Us</h4><div class="socials">${soc}</div>` : ""}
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
        <a href="student-login.html" style="margin-left:8px">Student Login</a> <a href="tutor-login.html" style="margin-left:8px">Tutor Login</a> <a href="admin.html" style="opacity:.45;margin-left:8px">Staff</a></div>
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
