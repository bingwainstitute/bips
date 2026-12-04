# BIPS Website – Bingwa Institute of Professional Studies

Website (HTML/CSS/JS in `public/`) + Node backend (`server.js`) + Supabase. Hosted on Render as a Web Service.

## 1. Supabase setup (10 minutes)
1. Create a project at supabase.com.
2. **SQL Editor** → paste all of `supabase/schema.sql` → Run. This creates tables, security rules (RLS), storage buckets, realtime and seed data (all your courses from the flyers, placeholder contacts).
3. **Authentication → Users → Add user**: create your admin login (email + password, tick "Auto confirm").
4. Make that user a super admin (SQL Editor, change the email):
   ```sql
   insert into public.admin_users (user_id, full_name, role)
   select id, 'Main Admin', 'super_admin' from auth.users where email = 'you@example.com';
   ```
5. **Project Settings → API**: copy the Project URL, `anon public` key and `service_role` key; you will add them as Render environment variables (section 2). Never put keys in the HTML/JS files.
6. **Authentication → URL Configuration**: set Site URL to your live website address (needed for student sign-up/password-reset emails). For testing, you can turn off "Confirm email" under Providers → Email.

## 2. Deploy on Render (Web Service)
This project has a small Node backend (`server.js`, no npm dependencies) that serves the website, injects your Supabase keys from environment variables, and sends emails through `POST /api/send-email`.

1. Push this folder to a GitHub repo (`server.js` and `package.json` at the repo root).
2. On render.com: **New → Web Service** → connect the repo (or **New → Blueprint** to use `render.yaml`).
3. Settings: **Runtime** Node, **Build Command** `echo "no build"`, **Start Command** `node server.js`, **Health Check Path** `/health`.
4. **Environment** variables:
   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | Project URL (Supabase → Settings → API) |
   | `SUPABASE_ANON_KEY` | `anon public` key |
   | `SUPABASE_SERVICE_ROLE_KEY` | `service_role` key. Server only; never put it in `public/` |
   | `RESEND_API_KEY` | from resend.com (optional; without it emails are skipped) |
   | `MAIL_FROM` | e.g. `BIPS <admissions@yourdomain.com>` (domain verified in Resend) |
5. Deploy. In Supabase → **Authentication → URL Configuration**, set **Site URL** to your Render URL (e.g. `https://bips-website.onrender.com`).
6. Admin dashboard: `/admin.html`.

Local run: copy `.env.example` values into your shell, then `node server.js` and open http://localhost:3000.
Note: free Render Web Services sleep after ~15 min idle (first visit takes ~30 s). The Supabase Edge Function in `supabase/functions/send-email` is no longer needed.

## 3. Student portal (registration numbers + student login)
When an admin sets an application to **Approved**, the server automatically:
1. creates the student's registration number, e.g. `BIPS20260001` (BIPS + year + 4-digit counter that restarts each year),
2. creates their login: **username = registration number, first password = the ID / passport number entered in the application**,
3. emails them the number and a link to `/student-login.html`.

Students cannot create accounts. Only approved applicants have a login. If an application is later changed away from Approved, that student can no longer log in.

**One-time setup:** run `supabase/student-portal.sql` in Supabase → SQL Editor (new installs already get it from `schema.sql`).
In the application window an admin can see the registration number, **Resend login email**, and **Reset password to ID number** (for forgotten passwords).
Students log in with a secure cookie session (8 hours), 5 wrong passwords lock that number for 15 minutes, and they are asked to change their password after the first login.
Optional env var: `SITE_URL` (e.g. `https://bips.onrender.com`) so email links always use your main address. Optional: `SESSION_SECRET`.
Recommended: Supabase → Authentication → Providers → Email → turn **off** "Allow new users to sign up" (admins are added by you in the dashboard).

## 3b. Tutors, student files, appraisals and online classes
**One-time setup:** run `supabase/classroom-portal.sql` in Supabase → SQL Editor (after `student-portal.sql`).

**Admin dashboard** gets three new pages:
- **Tutors**: add a tutor (name, email, the courses they teach). A temporary password is shown once and emailed. Use *Reset password* if they forget it.
- **Student Files**: upload a **timetable**, **fee structure** or other document for all students or one course, and post notices. Re-upload a newer timetable any time; students always see the latest first (marked *New*).
- **Tutor Appraisals**: average rating (1 to 5), distribution, and every student's comment per tutor.
- **Transcripts**: open a student's application → *Transcript for this student* → choose file → *Send transcript to student*.

**Student portal** shows live classes, announcements (from admin and tutors), timetable, fee structure, documents and the transcript. The transcript download is **locked until the student ticks a 1 to 5 rating for each of their tutors and submits**.

**Tutor portal** (`/tutor-login.html`): choose a class, see its students, send announcements, and create an online class link (video+audio+chat, audio+chat or text only). Links are valid for **3 hours**, then stop working and end the session. The lecturer can mute any student, allow students to unmute, remove a student and end the class; students cannot mute the lecturer.

**Online class limits:** classes run browser-to-browser (WebRTC), best for up to about **20 to 25 people**. Students send audio only; the lecturer sends video. On some mobile networks a direct connection is blocked; to fix that add a TURN server in Render environment variables: `TURN_URL` (e.g. `turn:your-turn-host:3478`), `TURN_USERNAME`, `TURN_CREDENTIAL`. For very large classes use a dedicated service (LiveKit, Jitsi, Daily).
Keep the Render service awake (UptimeRobot on `/health`), because live classes use a long-lived connection.

## 3c. LiveKit (better video classes, student cameras, bigger classes)
1. Create a free project at livekit.io. In the project settings copy the **WebSocket URL** (looks like `wss://yourproject.livekit.cloud`), the **API Key** and the **API Secret**.
2. In Render → Environment add `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, then redeploy.
3. That is all. **Video and audio classes now run on LiveKit** (lecturer video, student microphones and optional cameras, screen sharing, chat, raise hand). Text-only classes keep using the built-in system so they do not use LiveKit minutes. Remove the three variables to go back to the built-in system.
The same rules apply: class links last 3 hours then the server closes the LiveKit room; only the lecturer can mute, allow, remove or end; a muted student cannot publish until the lecturer clicks *Allow mic*, even if they refresh. Check livekit.io/pricing for the free plan limits.

**Sharing a link with several classes:** run `supabase/classroom-update.sql` once. In the Tutor Portal tick the classes that may join, and use *Send link to students…* to post the link to the classes you choose. A student can only join if their registered course is one of the ticked classes; otherwise the page says which course the class is for.

## 4. First things to do in the admin
- **Settings & Contacts**: phone, WhatsApp, email, address, office hours, map, social links. These update the whole website instantly.
- **Courses**: set real fees, durations and entry requirements (currently placeholders).
- **Announcements**: post news. **Admin Users**: add staff (Super Admin or Admissions Officer).

## Roles
- Admissions Officer: view/process applications, manage courses, news, settings, messages.
- Super Admin: all of the above + delete applications + manage admin users.

## Security notes
- Applicants' documents are in a private bucket; only admins can open them (signed links that expire in 5 minutes).
- The public can only submit applications through a validated database function; they cannot read anyone's data. Status checks need reference number + email.
- Export is a CSV with Excel-friendly encoding (open directly in Excel).
