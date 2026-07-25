# Nadar TMS — Transport Management System (v2)
**Nadar TMHNU, Theni** · Node.js + Express + MySQL backend, installable PWA front end.
Works on **desktop and mobile**.

## Roles & what they do
| Role     | Where        | Can do                                                                 |
|----------|--------------|-----------------------------------------------------------------------|
| Admin    | Desktop app  | Entry modules + assignments + FC alerts + reports (full control room)  |
| Incharge | Phone (PWA)  | Mark student attendance stop by stop; works offline and syncs later   |
| Parent   | Phone/desktop| Track the bus position and see their child's boarding status          |
| Driver   | Phone        | Log trip start time + km, end km + stop, and diesel filled (with date) |

## Modules in this build
- **Bus entry** — add/edit/delete buses, capacity, status.
- **Driver entry** — add/edit/delete drivers, licence number + expiry.
- **Student entry** — add/edit/delete students, RFID, class, guardian.
- **Routes & stops** — manage routes and **add/edit/delete stops** on each route.
- **Assign route** — put a **bus + driver + incharge** on a route for a date/shift.
- **FC & compliance alerts** — Fitness Certificate (FC), Insurance, Permit, PUC, and
  driving-licence expiries; flags anything due within 60 days or already expired.
- **Parent tracking** — live bus position along the route line + child attendance.
- **Attendance (incharge)** — the stop-by-stop boarding screen, offline-capable.
- **Evening attendance** — morning and evening shifts; the incharge picks the shift and marks each separately.
- **Driver trip & diesel log** — driver enters start time + starting km, then end km + stop reached on arrival, and records diesel litres (with cost/odometer/date).
- **Diesel usage (admin)** — per-vehicle totals: litres, distance, average mileage (km/L), and last fill date.
- **Reports** — consolidated attendance by date/route/shift listing every student by name (present and absent), with CSV download.

```
nadar-tms/
├── backend/
│   ├── server.js
│   ├── config/db.js
│   ├── middleware/auth.js              JWT + role-based access
│   ├── controllers/
│   │   ├── authController.js
│   │   ├── attendanceController.js
│   │   ├── crudController.js           generic CRUD for buses/drivers/students/routes/stops
│   │   ├── fleetController.js          FC alerts · assignments · location · parent view
│   │   └── dashboardController.js
│   ├── routes/api.js
│   ├── db/schema.sql                   schema + seed (admin/incharge/driver/parent, 2 routes, 10 students)
│   └── .env.example
└── app/                                installable PWA (desktop + mobile)
    ├── index.html
    ├── manifest.webmanifest
    ├── service-worker.js
    ├── css/app.css                     "transit-blind" design system + admin console
    ├── js/app.js                       login · incharge · admin console · parent · OUTBOX sync
    └── icons/
```

---

## How "offline" connects back to the online database

This is the part worth understanding. There are **three** distinct situations:

1. **Online (connected to the backend).**
   Every action — marking a student, adding a bus — is an API call that writes to
   MySQL immediately. Standard client–server.

2. **Offline mid-route (incharge loses signal).**
   The app must not lose attendance. Each mark goes into a local **OUTBOX** queue in the
   browser and the screen updates instantly (it shows "queued"). When the phone is back
   online — the browser fires an `online` event, or you reopen the app — a **sync worker**
   replays every queued mark to the server in order. The attendance API uses
   `INSERT … ON DUPLICATE KEY UPDATE`, so replaying the same mark twice is safe.
   Nothing is lost and nothing is double-counted.
   *Admin entry forms* (buses/drivers/students) intentionally require a connection — they
   happen at a desk — so the app tells you if you're offline instead of pretending to save.

3. **Demo mode (no backend at all, e.g. the standalone preview file).**
   Fully self-contained: built-in data saved in the browser so the whole app is explorable.
   There is nothing to sync to — this is a *preview*, not the offline-sync of situation 2.
   The header shows `Demo` vs `Live` so the two are never confused.

So: **offline never means a separate database.** It means a short-lived local queue that
drains into the one online MySQL database the moment the connection returns.

---

## 1. Run the backend (no npm install needed)
This package bundles `node_modules`, and the backend is a single self-contained
`server.js`, so you only need **Node.js 18+** and **MySQL**.
```bash
cd backend
mysql -u root -p < db/schema.sql      # create DB + seed
copy .env.example .env                 # set DB_PASSWORD (skip if MySQL root has none)
node server.js                         # http://localhost:5000/
```
See **RUN_ME_FIRST.txt** for a step-by-step Windows guide.

### Demo accounts (password for all: `password123`)
`admin@nadartms.in` · `incharge@nadartms.in` · `parent@nadartms.in` · `driver@nadartms.in`

---

## 2. Install on a phone (PWA)
1. Run the backend on a computer, find its LAN IP (e.g. `192.168.1.20`), then on the phone
   open `http://192.168.1.20:5000/` in Chrome (Android) or Safari (iPhone) on the same Wi-Fi.
   For production, host `app/` on any HTTPS URL (Netlify/Vercel/your server).
2. **Android/Chrome:** ⋮ → **Add to Home screen** → *Install*.
   **iPhone/Safari:** Share → **Add to Home Screen**.

### Optional real `.apk`
Host `app/` on HTTPS, paste the URL into **https://www.pwabuilder.com**, choose Android,
and it generates a signed `.apk`/`.aab`. No extra code.

---

## 3. Key API endpoints
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| POST | `/api/auth/login` | — | Sign in |
| GET/POST/PUT/DELETE | `/api/buses` `/api/drivers` `/api/students` `/api/routes` `/api/stops` | admin (write) | Entry modules |
| GET | `/api/fleet/alerts?days=60` | admin | FC/insurance/permit/PUC/licence alerts |
| GET/POST | `/api/assignments` | admin | Assign bus+driver+incharge to a route |
| GET | `/api/trips/today` · `/api/trips/:id/roster` | incharge | Attendance roster |
| POST | `/api/attendance/mark` | incharge | Mark a student (idempotent upsert) |
| POST | `/api/trips/:id/location` | incharge/driver | Push live bus position |
| GET | `/api/parent/me` | parent | Child + bus position + attendance |

All protected routes expect `Authorization: Bearer <token>`.

## 4. Notes / honest limits
- The parent screen shows the bus along the route line from its last reported stop. A live
  GPS pin on a real map needs a Google Maps API key (drop it into a Maps embed in the parent view).
- Demo accounts share one password and CORS is open for easy local testing. Before
  production: strong `JWT_SECRET`, HTTPS, locked-down CORS, rate-limiting, and input validation.
