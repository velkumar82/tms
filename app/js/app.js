/* ============================================================
   Nadar TMS — app logic (v2)
   Modes:
   • CONNECTED — talks to the Node/MySQL backend; attendance marks
     made offline are queued in an OUTBOX and synced when back online.
   • DEMO — if no backend is reachable (e.g. the standalone preview),
     runs fully offline on built-in data saved in this browser.
   ============================================================ */

const API_BASE = (location.origin.startsWith('http'))
  ? location.origin + '/api'
  : 'http://localhost:5000/api';

const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
let demoMode = false;

const store = {
  get token() { return localStorage.getItem('tms_token'); },
  set token(v) { v ? localStorage.setItem('tms_token', v) : localStorage.removeItem('tms_token'); },
  get user() { try { return JSON.parse(localStorage.getItem('tms_user')); } catch { return null; } },
  set user(v) { v ? localStorage.setItem('tms_user', JSON.stringify(v)) : localStorage.removeItem('tms_user'); },
};

const el = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstChild; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' }) : '—';
let toastTimer;
function toast(msg) { toastEl.textContent = msg; toastEl.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1900); }

/* ============================================================
   OUTBOX — queue attendance marks made while offline, replay later
   ============================================================ */
const outbox = {
  get all() { try { return JSON.parse(localStorage.getItem('tms_outbox')) || []; } catch { return []; } },
  set all(v) { localStorage.setItem('tms_outbox', JSON.stringify(v)); },
  add(item) { const a = this.all; a.push(item); this.all = a; },
  get size() { return this.all.length; },
};
async function flushOutbox() {
  if (demoMode || !store.token) return;
  let queue = outbox.all;
  if (!queue.length) return;
  const remaining = [];
  for (const item of queue) {
    try {
      await call('/attendance/mark', { method: 'POST', body: JSON.stringify(item) });
    } catch { remaining.push(item); }     // still offline → keep it
  }
  outbox.all = remaining;
  if (queue.length && !remaining.length) toast(`Synced ${queue.length} offline mark(s)`);
}
window.addEventListener('online', flushOutbox);

/* ============================================================
   DEMO DATABASE  (used in DEMO mode — persists in this browser)
   ============================================================ */
const SEED = {
  institutions: [
    { id:1, code:"INST-ENGG", name:"Nadar Engineering College", short_name:"Engineering" },
    { id:2, code:"INST-ARTS", name:"Nadar Arts & Science College", short_name:"Arts & Science" },
    { id:3, code:"INST-SCH",  name:"Nadar Higher Secondary School", short_name:"School" },
    { id:4, code:"INST-POLY", name:"Nadar Polytechnic College", short_name:"Polytechnic" },
  ],
  routes: [
    { id:1, route_code:'ROUTE-001', route_name:'College to Aundipatti', origin:'College', destination:'Aundipatti', total_distance:25, institution_id:1 },
    { id:2, route_code:'ROUTE-002', route_name:'College to Kanavilaku', origin:'College', destination:'Kanavilaku', total_distance:15, institution_id:2 },
  ],
  stops: [
    { id:1, route_id:1, stop_name:'College',       sequence:1, scheduled_time:'07:00' },
    { id:2, route_id:1, stop_name:'New Bus Stand', sequence:2, scheduled_time:'07:20' },
    { id:3, route_id:1, stop_name:'Kanavilaku',    sequence:3, scheduled_time:'07:40' },
    { id:4, route_id:1, stop_name:'Aundipatti',    sequence:4, scheduled_time:'08:30' },
    { id:5, route_id:2, stop_name:'College',       sequence:1, scheduled_time:'07:10' },
    { id:6, route_id:2, stop_name:'Market Road',   sequence:2, scheduled_time:'07:30' },
    { id:7, route_id:2, stop_name:'Kanavilaku',    sequence:3, scheduled_time:'07:55' },
  ],
  buses: [
    { id:1, registration_number:'TN-59-AB-1234', bus_model:'Ashok Leyland', capacity:60, status:'active', route_id:1,
      fc_number:'FC-2024-1234', fc_expiry:offset(12), insurance_expiry:offset(95), permit_expiry:offset(200), puc_expiry:offset(5), institution_id:1 },
    { id:2, registration_number:'TN-59-AB-5678', bus_model:'Tata Starbus', capacity:55, status:'active', route_id:2,
      fc_number:'FC-2024-5678', fc_expiry:offset(140), insurance_expiry:offset(-3), permit_expiry:offset(60), puc_expiry:offset(90), institution_id:2 },
  ],
  drivers: [
    { id:1, name:'Selvam', license_number:'TN5920230001', license_expiry:offset(400), phone:'9000000003', route_id:1, status:'active', institution_id:1 },
    { id:2, name:'Raja',   license_number:'TN5920230002', license_expiry:offset(20),  phone:'9000000005', route_id:2, status:'active', institution_id:2 },
  ],
  students: [
    { id:1, student_id:'STU-001', name:'Arjun Sharma', class_grade:'10-A', rfid_card:'RF0001', guardian_phone:'9812300001', route_id:1, stop_id:1, institution_id:1 },
    { id:2, student_id:'STU-002', name:'Priya Kumari', class_grade:'10-A', rfid_card:'RF0002', guardian_phone:'9812300002', route_id:1, stop_id:1, institution_id:1 },
    { id:3, student_id:'STU-003', name:'Arun Verma',   class_grade:'9-B',  rfid_card:'RF0003', guardian_phone:'9812300003', route_id:1, stop_id:1, institution_id:1 },
    { id:4, student_id:'STU-004', name:'Sneha Singh',  class_grade:'9-B',  rfid_card:'RF0004', guardian_phone:'9812300004', route_id:1, stop_id:2, institution_id:1 },
    { id:5, student_id:'STU-005', name:'Vikram Patel', class_grade:'8-C',  rfid_card:'RF0005', guardian_phone:'9812300005', route_id:1, stop_id:2, institution_id:1 },
    { id:6, student_id:'STU-006', name:'Anjali Das',   class_grade:'8-C',  rfid_card:'RF0006', guardian_phone:'9812300006', route_id:1, stop_id:2, institution_id:3 },
    { id:7, student_id:'STU-007', name:'Kavya Reddy',  class_grade:'11-A', rfid_card:'RF0007', guardian_phone:'9812300007', route_id:1, stop_id:3, institution_id:3 },
    { id:8, student_id:'STU-008', name:'Rahul Nair',   class_grade:'11-A', rfid_card:'RF0008', guardian_phone:'9812300008', route_id:1, stop_id:3, institution_id:3 },
    { id:9, student_id:'STU-009', name:'Deepa Menon',  class_grade:'7-A',  rfid_card:'RF0009', guardian_phone:'9812300009', route_id:1, stop_id:3, institution_id:3 },
    { id:10,student_id:'STU-010', name:'Karthik Raja', class_grade:'12-B', rfid_card:'RF0010', guardian_phone:'9812300010', route_id:1, stop_id:4, institution_id:3 },
  ],
  incharges: [{ id:2, name:'Murugan', institution_id:1 }],
  trip_logs: [
    { id:1, bus_id:1, driver_id:3, log_date:offset(-1), shift:'trip1', start_time:offset(-1)+' 07:00', start_km:45200, end_time:offset(-1)+' 08:30', end_km:45250, end_stop:'Aundipatti' },
    { id:2, bus_id:2, driver_id:3, log_date:offset(-1), shift:'trip2', start_time:offset(-1)+' 07:10', start_km:38010, end_time:offset(-1)+' 08:05', end_km:38040, end_stop:'Kanavilaku' },
  ],
  fuel_logs: [
    { id:1, bus_id:1, driver_id:3, liters:40.0, cost:3800, odometer:45250, fuel_date:offset(-1) },
    { id:2, bus_id:1, driver_id:3, liters:35.5, cost:3400, odometer:45100, fuel_date:offset(-6) },
    { id:3, bus_id:2, driver_id:3, liters:38.0, cost:3610, odometer:38040, fuel_date:offset(-1) },
  ],
  maintenance_logs: [
    { id:1, bus_id:1, service_date:offset(-40), service_type:'General service + oil change', cost:6500, odometer:45000, next_due_date:offset(8), notes:'Replaced air filter' },
    { id:2, bus_id:2, service_date:offset(-80), service_type:'Brake pads + tyre rotation', cost:9200, odometer:31800, next_due_date:offset(-3), notes:'Front brakes' },
  ],
  tyres: [
    { id:1, bus_id:1, tyre_position:"Front Left", tyre_brand:"MRF", tyre_size:"10.00 R20", year_of_make:2024, tyre_quality:"original", purchase_price:18500, fitted_odometer_km:42000, current_km_run:40000, expected_life_km:60000, condition_status:"good", tyre_status:"active" },
    { id:2, bus_id:1, tyre_position:"Front Right", tyre_brand:"Apollo", tyre_size:"10.00 R20", year_of_make:2024, tyre_quality:"original", purchase_price:18200, fitted_odometer_km:42000, current_km_run:40000, expected_life_km:60000, condition_status:"good", tyre_status:"active" },
    { id:3, bus_id:2, tyre_position:"Rear Left Outer", tyre_brand:"CEAT", tyre_size:"10.00 R20", year_of_make:2023, tyre_quality:"second", purchase_price:9500, fitted_odometer_km:30000, current_km_run:55000, expected_life_km:55000, condition_status:"worn", tyre_status:"replaced" },
  ],
};
function offset(days) { const d = new Date(); d.setDate(d.getDate() + days); return d.toISOString().slice(0,10); }

const demoDB = {
  load(t) { try { return JSON.parse(localStorage.getItem('tms_demo_' + t)) || structuredClone(SEED[t]); } catch { return structuredClone(SEED[t]); } },
  save(t, rows) { localStorage.setItem('tms_demo_' + t, JSON.stringify(rows)); },
  list(t, filter) { let rows = this.load(t); if (filter?.route_id) rows = rows.filter(r => String(r.route_id) === String(filter.route_id)); if (filter?.institution_id) rows = rows.filter(r => String(r.institution_id) === String(filter.institution_id)); return rows; },
  create(t, data) { const rows = this.load(t); const id = Math.max(0, ...rows.map(r => r.id)) + 1; const row = { id, ...data }; rows.push(row); this.save(t, rows); return row; },
  update(t, id, data) { const rows = this.load(t); const i = rows.findIndex(r => r.id == id); if (i>-1) rows[i] = { ...rows[i], ...data }; this.save(t, rows); return rows[i]; },
  remove(t, id) { this.save(t, this.load(t).filter(r => r.id != id)); },
};
let currentShift = 'morning';
const demoMarks = (shift = currentShift) => { try { return JSON.parse(localStorage.getItem('tms_demo_marks_' + shift)) || {}; } catch { return {}; } };
const saveDemoMarks = (m, shift = currentShift) => localStorage.setItem('tms_demo_marks_' + shift, JSON.stringify(m));
const presentSet = (shift) => { const m = demoMarks(shift); return new Set(Object.keys(m).filter(k => m[k] === 'present').map(Number)); };
const presentAnyShift = () => { const a = presentSet('morning'), b = presentSet('evening'); return new Set([...a, ...b]); };

/* ============================================================
   API LAYER
   ============================================================ */
async function call(path, opts = {}) {
  const res = await fetch(API_BASE + path, { ...opts, headers: {
    'Content-Type': 'application/json',
    ...(store.token ? { Authorization: 'Bearer ' + store.token } : {}),
    ...(opts.headers || {}),
  }});
  if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.error || 'Request failed'); }
  return res.json();
}

const api = {
  async login(email, password) {
    try {
      const data = await call('/auth/login', { method:'POST', body: JSON.stringify({ email, password }) });
      demoMode = false; return data;
    } catch (e) {
      const acc = DEMO_ACCOUNTS[email];
      if (acc && acc.password === password) { demoMode = true; return { token:'demo-'+acc.user.role, user: acc.user }; }
      throw new Error(navigator.onLine ? (e.message || 'Login failed') : 'You are offline. Use a demo account.');
    }
  },
  // generic resource access (admin modules)
  async listRes(t, filter) {
    if (demoMode) return { items: demoDB.list(t, filter) };
    const qs = [];
    if (filter?.route_id) qs.push('route_id=' + filter.route_id);
    if (filter?.institution_id) qs.push('institution_id=' + filter.institution_id);
    return call(`/${t}${qs.length ? '?' + qs.join('&') : ''}`);
  },
  async saveRes(t, data, id) {
    if (demoMode) return id ? demoDB.update(t, id, data) : demoDB.create(t, data);
    return call(`/${t}${id ? '/'+id : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(data) });
  },
  async delRes(t, id) { if (demoMode) return demoDB.remove(t, id); return call(`/${t}/${id}`, { method:'DELETE' }); },
  async refs() {
    if (demoMode) return { routes: demoDB.list('routes'), buses: demoDB.list('buses'), drivers: demoDB.list('drivers'), incharges: SEED.incharges, institutions: demoDB.list('institutions') };
    return call('/fleet/refs');
  },
  async busFuel(busId) { if (demoMode) return demoBusFuel(busId); return call(`/fuel/bus/${busId}`); },
  async addFuelAdmin(body) { if (demoMode) { const b = demoDB.list('buses').find(x=>x.id==body.bus_id)||{}; return demoDB.create('fuel_logs', { ...body, driver_id:1, registration_number:b.registration_number }); } return call('/fuel', { method:'POST', body: JSON.stringify(body) }); },
  async upload(name, data) { if (demoMode) return { path: data }; return call('/upload', { method:'POST', body: JSON.stringify({ name, data }) }); },
  async notifications() {
    if (demoMode) {
      let all = []; try { all = JSON.parse(localStorage.getItem('tms_demo_notifs')) || []; } catch {}
      const u = store.user || {};
      if (u.role === 'incharge') all = all.filter(n=>n.incharge_id==u.id);
      else if (u.role === 'institution') all = all.filter(n=>!n.institution_id || n.institution_id==u.institution_id);
      else if (u.role === 'parent') all = all.filter(n=>n.route_id==1);  // demo child rides route 1
      else if (u.role === 'driver') all = [];
      return { items: all.slice(-20).reverse() };
    }
    return call('/notifications');
  },
  async alerts(days = 30) { if (demoMode) return demoAlerts(days); return call(`/fleet/alerts?days=${days}`); },
  async assignments() { if (demoMode) return { items: demoAssignments() }; return call('/assignments'); },
  async report(date, routeId, shift, institutionId) { if (demoMode) return demoReport(date, routeId, shift, institutionId); const q = `?date=${date}${routeId?`&routeId=${routeId}`:''}${shift?`&shift=${shift}`:''}${institutionId?`&institutionId=${institutionId}`:''}`; return call(`/reports/attendance${q}`); },
  async repAbsentees(from, to, inst) { if (demoMode) return demoRepAbsentees(from, to, inst); return call(`/reports/absentees?from=${from}&to=${to}${inst?`&institutionId=${inst}`:''}`); },
  async repFuel(from, to, inst) { if (demoMode) return demoRepFuel(from, to, inst); return call(`/reports/fuel-usage?from=${from}&to=${to}${inst?`&institutionId=${inst}`:''}`); },
  async repDistance(from, to, inst) { if (demoMode) return demoRepDistance(from, to, inst); return call(`/reports/distance?from=${from}&to=${to}${inst?`&institutionId=${inst}`:''}`); },
  async repDriverTrips(from, to) { if (demoMode) return demoRepDriverTrips(from, to); return call(`/reports/driver-trips?from=${from}&to=${to}`); },
  async repMaint(from, to, inst) { if (demoMode) return demoRepMaint(from, to, inst); return call(`/reports/maintenance?from=${from}&to=${to}${inst?`&institutionId=${inst}`:''}`); },
  async fuelReport() { if (demoMode) return demoFuelReport(); return call('/reports/fuel'); },

  // driver module
  async driverBuses() { if (demoMode) return { items: demoDB.list('buses').map(b => ({ id:b.id, registration_number:b.registration_number, route_code:(demoDB.list('routes').find(r=>r.id===b.route_id)||{}).route_code })) }; return call('/driver/buses'); },
  async driverOpen() { if (demoMode) { const o = demoDB.list('trip_logs').find(t => t.driver_id===3 && !t.end_time); return { open:o||null }; } return call('/driver/open'); },
  async startTrip(body) { if (demoMode) { const shift = ['trip1','trip2','trip3','trip4','trip5'].includes(body.shift)?body.shift:'trip1';
      const dup = demoDB.list('trip_logs').find(t=>t.driver_id===3 && (t.log_date||'').slice(0,10)===offset(0) && t.shift===shift);
      if (dup) throw new Error(dup.end_time?`Today's ${shift.replace('trip','trip ')} is already completed — it cannot be entered again.`:`Today's ${shift.replace('trip','trip ')} is already started.`);
      const b = demoDB.list('buses').find(x=>x.id==body.bus_id)||{}; return demoDB.create('trip_logs', { ...body, shift, driver_id:3, log_date:offset(0), start_time:new Date().toISOString(), registration_number:b.registration_number }); } return call('/driver/trip/start', { method:'POST', body: JSON.stringify(body) }); },
  async endTrip(body) { if (demoMode) return demoDB.update('trip_logs', body.id, { end_time:new Date().toISOString(), end_km:body.end_km, end_stop:body.end_stop }); return call('/driver/trip/end', { method:'POST', body: JSON.stringify(body) }); },
  async addFuel(body) { if (demoMode) { const b = demoDB.list('buses').find(x=>x.id==body.bus_id)||{}; return demoDB.create('fuel_logs', { ...body, driver_id:3, registration_number:b.registration_number }); } return call('/driver/fuel', { method:'POST', body: JSON.stringify(body) }); },
  async driverLogs() { if (demoMode) { const reg = id => (demoDB.list('buses').find(b=>b.id==id)||{}).registration_number;
    return { trips: demoDB.list('trip_logs').filter(t=>t.driver_id===3).map(t=>({ ...t, registration_number:reg(t.bus_id) })).reverse(),
             fuel: demoDB.list('fuel_logs').filter(f=>f.driver_id===3).map(f=>({ ...f, registration_number:reg(f.bus_id) })).reverse() }; }
    return call('/driver/logs'); },
  async driverMe() { if (demoMode) return demoDriverMe(); return call('/driver/me'); },
  async assign(body) { if (demoMode) return demoAssign(body); return call('/assignments', { method:'POST', body: JSON.stringify(body) }); },
  async dashboard() { if (demoMode) return demoDashboard(); return call('/dashboard'); },

  // user accounts / logins
  async listUsers(role) { if (demoMode) return { items: demoUsers().filter(u=>!role||u.role===role) }; return call(`/users${role?`?role=${role}`:''}`); },
  async saveUser(data, id) { if (demoMode) return demoUserSave(data, id); return call(`/users${id?'/'+id:''}`, { method: id?'PUT':'POST', body: JSON.stringify(data) }); },
  async delUser(id) { if (demoMode) return demoUserDel(id); return call(`/users/${id}`, { method:'DELETE' }); },

  // incharge
  async todayTrip(shift, routeId) { if (demoMode) { const routes=(demoDB.list('routes')||[]).map(r=>({id:r.id,route_code:r.route_code,route_name:r.route_name})); return { trip: demoTrip(shift), routes }; } return call(`/trips/today?shift=${shift||'morning'}${routeId?`&route_id=${routeId}`:''}`); },
  async roster(id, shift) { if (demoMode) return demoRoster(shift); return call(`/trips/${id}/roster`); },
  async mark(tripId, studentId, stopId, status) {
    if (demoMode) { const m = demoMarks(); m[studentId] = status; saveDemoMarks(m); return { ok:true }; }
    const body = { tripId, studentId, stopId, status };
    try { return await call('/attendance/mark', { method:'POST', body: JSON.stringify(body) }); }
    catch { outbox.add(body); return { ok:true, queued:true }; }   // OFFLINE → queue
  },
  async pushLocation(tripId, lat, lng, stopId) {
    if (demoMode) return { ok:true };
    try { return await call(`/trips/${tripId}/location`, { method:'POST', body: JSON.stringify({ latitude:lat, longitude:lng, stopId }) }); }
    catch { return { ok:false }; }
  },
  async submit(id) { if (demoMode) return { ok:true }; return call('/attendance/submit', { method:'POST', body: JSON.stringify({ tripId:id }) }); },
  async parent() { if (demoMode) return demoParent(); return call('/parent/me'); },
};

const DEMO_ACCOUNTS = {
  'admin@nadartms.in':    { password:'password123', user:{ id:1, name:'Admin Office', role:'admin' } },
  'executive@nadartms.in':{ password:'password123', user:{ id:5, name:'Executive Office', role:'executive' } },
  'institution@nadartms.in':{ password:'password123', user:{ id:6, name:'Institution Incharge', role:'institution', institution_id:1 } },
  'incharge@nadartms.in': { password:'password123', user:{ id:2, name:'Murugan', role:'incharge' } },
  'driver@nadartms.in':   { password:'password123', user:{ id:3, name:'Selvam', role:'driver' } },
  'parent@nadartms.in':   { password:'password123', user:{ id:4, name:'Lakshmi', role:'parent' } },
};

/* ---- demo computed responses ---- */
function demoTrip(shift = currentShift) { const r = demoDB.list('routes')[0]; const b = demoDB.list('buses').find(x=>x.route_id===r.id)||{}; const d = demoDB.list('drivers').find(x=>x.route_id===r.id)||{};
  return { id: shift==='evening'?2:1, route_code:r.route_code, origin:r.origin, destination:r.destination, shift, status: shift==='evening'?'scheduled':'running', registration_number:b.registration_number, driver_name:d.name }; }
function demoRoster(shift = currentShift) { const marks = demoMarks(shift); let stops = demoDB.list('stops',{route_id:1});
  const r = demoDB.list('routes').find(x=>x.id===1)||{};
  const evening = shift==='evening';
  stops = stops.slice().sort((a,b)=> evening ? b.sequence-a.sequence : a.sequence-b.sequence);
  const list = stops.map(s => ({ ...s, students: demoDB.list('students',{route_id:1}).filter(st=>st.stop_id===s.id).map(st=>({ ...st, status: marks[st.id]||'absent' })) }));
  const all = demoDB.list('students',{route_id:1}); const present = all.filter(s=>marks[s.id]==='present').length;
  return { stops:list, shift, direction: evening?{from:r.destination,to:r.origin}:{from:r.origin,to:r.destination}, summary:{ total:all.length, present, absent:all.length-present } }; }
function demoDashboard() { const present = presentAnyShift().size;
  return { stats:{ activeBuses: demoDB.list('buses').filter(b=>b.status==='active').length, students: demoDB.list('students').length, routes: demoDB.list('routes').length, presentToday: present },
    trips: demoAssignments().map(a=>({ ...a, status: a.shift==='morning'?'running':'scheduled' })) }; }
/* ---- standing assignments (demo) ---- */
const ASSIGN_SEED = [
  { id:1, route_id:1, shift:'morning', bus_id:1, driver_id:1, incharge_id:2 },
  { id:2, route_id:1, shift:'evening', bus_id:1, driver_id:1, incharge_id:2 },
  { id:3, route_id:2, shift:'morning', bus_id:2, driver_id:2, incharge_id:2 },
  { id:4, route_id:2, shift:'evening', bus_id:2, driver_id:2, incharge_id:2 },
];
const demoAssignLoad = () => { try { return JSON.parse(localStorage.getItem('tms_demo_assign')) || structuredClone(ASSIGN_SEED); } catch { return structuredClone(ASSIGN_SEED); } };
const demoAssignSave = (rows) => localStorage.setItem('tms_demo_assign', JSON.stringify(rows));
function demoAssignments() {
  const routes=demoDB.list('routes'), buses=demoDB.list('buses'), drivers=demoDB.list('drivers');
  return demoAssignLoad().map(a => { const r=routes.find(x=>x.id==a.route_id)||{}, b=buses.find(x=>x.id==a.bus_id)||{}, d=drivers.find(x=>x.id==a.driver_id)||{};
    return { ...a, route_code:r.route_code, route_name:r.route_name, registration_number:b.registration_number, driver_name:d.name, incharge_name:'Murugan' }; });
}
function demoAssign(body) {
  const shifts = (!body.shift || body.shift==='both') ? ['morning','evening'] : [body.shift];
  let rows = demoAssignLoad();
  shifts.forEach(sh => { const i = rows.findIndex(a => a.route_id==+body.route_id && a.shift===sh);
    const prev = i>-1 ? rows[i] : {};
    const rec = { route_id:+body.route_id, shift:sh,
      bus_id: body.bus_id!=null && body.bus_id!=='' ? +body.bus_id : (prev.bus_id ?? null),
      driver_id: body.driver_id!=null && body.driver_id!=='' ? +body.driver_id : (prev.driver_id ?? null),
      incharge_id: body.incharge_id ? +body.incharge_id : null };
    if (i>-1) rows[i] = { ...prev, ...rec }; else rows.push({ id:Math.max(0,...rows.map(r=>r.id))+1, ...rec }); });
  demoAssignSave(rows);
  // demo notification for incharge / institution / parents
  try {
    const r = demoDB.list('routes').find(x=>x.id==body.route_id)||{};
    const b = demoDB.list('buses').find(x=>x.id==body.bus_id)||{};
    const d = demoDB.list('drivers').find(x=>x.id==body.driver_id)||{};
    const u = (REFS.incharges||[]).find(x=>x.id==body.incharge_id)||{};
    const msg = `Route ${r.route_code||body.route_id} (${shifts.join(' & ')}) assigned — Bus ${b.registration_number||'—'}, Driver ${d.name||'—'}, Incharge ${u.name||'—'}`;
    const all = JSON.parse(localStorage.getItem('tms_demo_notifs')||'[]');
    all.push({ id:(all.length?Math.max(...all.map(n=>n.id)):0)+1, message:msg, route_id:+body.route_id,
      institution_id:r.institution_id||null, incharge_id:body.incharge_id?+body.incharge_id:null, created_at:new Date().toISOString() });
    localStorage.setItem('tms_demo_notifs', JSON.stringify(all.slice(-30)));
  } catch {}
  return { ok:true };
}
function demoDriverMe() {
  const driver = demoDB.list('drivers').find(d=>d.id===1) || null;   // demo driver = Selvam (drivers.id 1)
  const routes=demoDB.list('routes'), buses=demoDB.list('buses');
  const assignments = demoAssignLoad().filter(a=>a.driver_id===1).map(a=>{ const r=routes.find(x=>x.id==a.route_id)||{}, b=buses.find(x=>x.id==a.bus_id)||{};
    return { shift:a.shift, route_code:r.route_code, route_name:r.route_name, origin:r.origin, destination:r.destination, bus_id:b.id, registration_number:b.registration_number }; });
  const reg = id => (buses.find(b=>b.id==id)||{}).registration_number;
  const all = demoDB.list('trip_logs').filter(t=>t.driver_id===3).map(t=>({ ...t, registration_number:reg(t.bus_id) }));
  const trips = all.slice().reverse();
  const fuel  = demoDB.list('fuel_logs').filter(f=>f.driver_id===3).map(f=>({ ...f, registration_number:reg(f.bus_id) })).reverse();
  const open  = all.find(t=>!t.end_time) || null;
  const isToday = t => (t.log_date||'').slice(0,10) === offset(0);
  const today = {}; all.filter(isToday).forEach(t=>{ today[t.shift]=t; });
  return { driver, assignments, open, today, logs:{ trips, fuel } };
}
function demoAlerts(days) { const today = new Date(); today.setHours(0,0,0,0); const left = d => d ? Math.ceil((new Date(d)-today)/86400000) : null;
  const al = []; const flag=(subject,type,date)=>{ const l=left(date); if(l!==null&&l<=days) al.push({subject,type,date,daysLeft:l,expired:l<0}); };
  demoDB.list('buses').forEach(b=>{ flag(b.registration_number,'Fitness Certificate (FC)',b.fc_expiry); flag(b.registration_number,'Insurance',b.insurance_expiry); flag(b.registration_number,'Permit',b.permit_expiry); flag(b.registration_number,'Pollution (PUC)',b.puc_expiry); });
  demoDB.list('drivers').forEach(d=>flag(d.name+' (licence)','Driving Licence',d.license_expiry));
  demoDB.list('maintenance_logs').forEach(m=>{ if(m.next_due_date) flag(busLabel(m.bus_id),'Service due',m.next_due_date); });
  al.sort((a,b)=>a.daysLeft-b.daysLeft); return { withinDays:days, count:al.length, alerts:al }; }
const USERS_SEED = [
  { id:1, name:'Admin Office', email:'admin@nadartms.in', role:'admin' },
  { id:2, name:'Murugan', email:'incharge@nadartms.in', role:'incharge', institution_id:1 },
  { id:3, name:'Selvam', email:'driver@nadartms.in', role:'driver', institution_id:1 },
  { id:4, name:'Lakshmi', email:'parent@nadartms.in', role:'parent' },
];
const demoUsers = () => { try { return JSON.parse(localStorage.getItem('tms_demo_users')) || structuredClone(USERS_SEED); } catch { return structuredClone(USERS_SEED); } };
const demoUsersSave = (rows) => localStorage.setItem('tms_demo_users', JSON.stringify(rows));
function demoUserSave(data, id) {
  const rows = demoUsers();
  if (id) { const i = rows.findIndex(u=>u.id==id); if (i>-1) rows[i] = { ...rows[i], name:data.name, email:data.email, role:data.role, phone:data.phone, institution_id:data.institution_id||null }; }
  else { const nid = Math.max(0,...rows.map(u=>u.id))+1; rows.push({ id:nid, name:data.name, email:data.email, role:data.role, phone:data.phone, institution_id:data.institution_id||null }); }
  demoUsersSave(rows); return { ok:true };
}
function demoUserDel(id) { demoUsersSave(demoUsers().filter(u=>u.id!=id)); return { ok:true }; }

function demoParent() { const child = demoDB.list('students').find(s=>s.id===1); const r = demoDB.list('routes').find(x=>x.id===child.route_id);
  const stops = demoDB.list('stops',{route_id:child.route_id}); const onBus = presentAnyShift().has(child.id);  return { child:{ ...child, route_code:r.route_code, route_name:r.route_name, stop_name:(stops.find(s=>s.id===child.stop_id)||{}).stop_name, trip:{id:1,status:'running'} },
    location:{ stop_name:'New Bus Stand', recorded_at:new Date().toISOString() }, attendance:{ status: onBus?'present':'absent' }, stops }; }
function demoReport(date, routeId, shift, institutionId) {
  const today = new Date().toISOString().slice(0,10);
  const inWindow = (date === today);
  const present = (id) => { if (!inWindow) return false;
    if (shift) return demoMarks(shift)[id] === 'present';
    return presentAnyShift().has(Number(id)); };
  const stopName = (id) => (demoDB.list('stops').find(s=>s.id===id)||{}).stop_name;
  const routeOf = (id) => demoDB.list('routes').find(r=>r.id===id)||{};
  const instOf = (id) => (demoDB.list('institutions').find(i=>i.id===id)||{}).short_name;
  let students = demoDB.list('students');
  if (routeId) students = students.filter(s=>String(s.route_id)===String(routeId));
  if (institutionId) students = students.filter(s=>String(s.institution_id)===String(institutionId));
  const rows = students.map(s => { const r = routeOf(s.route_id); const p = present(s.id);
    return { student_id:s.student_id, name:s.name, class_grade:s.class_grade, guardian_phone:s.guardian_phone,
      route_code:r.route_code, route_name:r.route_name, stop_name:stopName(s.stop_id), institution:instOf(s.institution_id),
      status: p?'present':'absent', boarding_time: p? new Date().toISOString():null }; });
  const pc = rows.filter(r=>r.status==='present').length;
  return { date, routeId, shift, summary:{ total:rows.length, present:pc, absent:rows.length-pc, rate: rows.length?Math.round(pc/rows.length*100):0 }, rows };
}
const inRange = (d, from, to) => { const x=(d||'').slice(0,10); return x>=from && x<=to; };
const instOfBus = (busId) => { const b=demoDB.list('buses').find(x=>x.id==busId)||{}; const i=demoDB.list('institutions').find(y=>y.id===b.institution_id)||{}; return i.short_name||'Unassigned'; };
function demoRepFuel(from, to, inst) {
  let fuel = demoDB.list('fuel_logs').filter(f=>inRange(f.fuel_date,from,to));
  if (inst) fuel = fuel.filter(f=>{ const b=demoDB.list('buses').find(x=>x.id==f.bus_id)||{}; return String(b.institution_id)===String(inst); });
  const dayMap={}, busMap={}, instMap={};
  fuel.forEach(f=>{ const d=(f.fuel_date||'').slice(0,10); const b=demoDB.list('buses').find(x=>x.id==f.bus_id)||{}; const iname=instOfBus(f.bus_id);
    (dayMap[d]=dayMap[d]||{date:d,liters:0,cost:0,fills:0}); dayMap[d].liters+=+f.liters||0; dayMap[d].cost+=+f.cost||0; dayMap[d].fills++;
    (busMap[f.bus_id]=busMap[f.bus_id]||{registration_number:b.registration_number,institution:iname,liters:0,cost:0,fills:0}); busMap[f.bus_id].liters+=+f.liters||0; busMap[f.bus_id].cost+=+f.cost||0; busMap[f.bus_id].fills++;
    (instMap[iname]=instMap[iname]||{institution:iname,liters:0,cost:0,fills:0}); instMap[iname].liters+=+f.liters||0; instMap[iname].cost+=+f.cost||0; instMap[iname].fills++; });
  return { from, to, days:Object.values(dayMap).sort((a,b)=>a.date<b.date?-1:1), byBus:Object.values(busMap).sort((a,b)=>b.liters-a.liters), byInstitution:Object.values(instMap).sort((a,b)=>b.liters-a.liters) };
}
function demoRepDistance(from, to, inst) {
  let trips = demoDB.list('trip_logs').filter(t=>t.end_km!=null && t.start_km!=null && inRange(t.log_date,from,to));
  if (inst) trips = trips.filter(t=>{ const b=demoDB.list('buses').find(x=>x.id==t.bus_id)||{}; return String(b.institution_id)===String(inst); });
  const dayMap={}, busMap={}, instMap={};
  trips.forEach(t=>{ const d=(t.log_date||'').slice(0,10); const b=demoDB.list('buses').find(x=>x.id==t.bus_id)||{}; const iname=instOfBus(t.bus_id); const km=(+t.end_km)-(+t.start_km);
    (dayMap[d]=dayMap[d]||{date:d,km:0,trips:0}); dayMap[d].km+=km; dayMap[d].trips++;
    (busMap[t.bus_id]=busMap[t.bus_id]||{registration_number:b.registration_number,institution:iname,km:0,trips:0}); busMap[t.bus_id].km+=km; busMap[t.bus_id].trips++;
    (instMap[iname]=instMap[iname]||{institution:iname,km:0,trips:0}); instMap[iname].km+=km; instMap[iname].trips++; });
  return { from, to, days:Object.values(dayMap).sort((a,b)=>a.date<b.date?-1:1), byBus:Object.values(busMap).sort((a,b)=>b.km-a.km), byInstitution:Object.values(instMap).sort((a,b)=>b.km-a.km) };
}
function demoRepMaint(from, to, inst) {
  let recs = demoDB.list('maintenance_logs').filter(m=>inRange(m.service_date,from,to));
  if (inst) recs = recs.filter(m=>{ const b=demoDB.list('buses').find(x=>x.id==m.bus_id)||{}; return String(b.institution_id)===String(inst); });
  const busMap={}, instMap={};
  const records = recs.map(m=>{ const b=demoDB.list('buses').find(x=>x.id==m.bus_id)||{}; const iname=instOfBus(m.bus_id);
    (busMap[m.bus_id]=busMap[m.bus_id]||{registration_number:b.registration_number,institution:iname,jobs:0,cost:0}); busMap[m.bus_id].jobs++; busMap[m.bus_id].cost+=+m.cost||0;
    (instMap[iname]=instMap[iname]||{institution:iname,jobs:0,cost:0}); instMap[iname].jobs++; instMap[iname].cost+=+m.cost||0;
    return { service_date:m.service_date, service_type:m.service_type, cost:+m.cost||0, odometer:m.odometer, notes:m.notes, registration_number:b.registration_number, institution:iname }; })
    .sort((a,b)=>a.service_date<b.service_date?1:-1);
  return { from, to, records, byBus:Object.values(busMap).sort((a,b)=>b.cost-a.cost), byInstitution:Object.values(instMap).sort((a,b)=>b.cost-a.cost) };
}
function demoRepDriverTrips(from, to) {
  const trips = demoDB.list('trip_logs').filter(t=>inRange(t.log_date,from,to));
  const reg = id => (demoDB.list('buses').find(b=>b.id==id)||{}).registration_number;
  const dmap = {};
  const records = trips.map(t=>{ const name = 'Selvam (Driver)'; const km = (t.end_km!=null&&t.start_km!=null)?t.end_km-t.start_km:null;
    (dmap[name]=dmap[name]||{driver_name:name,trips:0,completed:0,km:0,days:new Set()});
    dmap[name].trips++; if(t.end_time)dmap[name].completed++; dmap[name].km+=km||0; dmap[name].days.add((t.log_date||'').slice(0,10));
    return { log_date:t.log_date, shift:t.shift, driver_name:name, registration_number:reg(t.bus_id), start_km:t.start_km, end_km:t.end_km, km, end_stop:t.end_stop }; });
  return { from, to, records, byDriver:Object.values(dmap).map(d=>({...d, days:d.days.size})).sort((a,b)=>b.trips-a.trips) };
}
function demoRepAbsentees(from, to, inst) {
  let students = demoDB.list('students'); if (inst) students = students.filter(s=>String(s.institution_id)===String(inst));
  const marks = presentAnyShift();  // demo only has "today" marks
  const today = new Date().toISOString().slice(0,10);
  const dayInRange = inRange(today, from, to);
  const rows = students.map(s=>{ const school_days = dayInRange?1:0; const present_days = (dayInRange && marks.has(Number(s.id)))?1:0;
    const inst2 = (demoDB.list('institutions').find(i=>i.id===s.institution_id)||{}).short_name;
    const r = demoDB.list('routes').find(x=>x.id===s.route_id)||{};
    return { student_id:s.student_id, name:s.name, class_grade:s.class_grade, institution:inst2, route_code:r.route_code, school_days, present_days, absent_days:Math.max(0,school_days-present_days) }; })
    .sort((a,b)=>b.absent_days-a.absent_days);
  const present = rows.reduce((s,r)=>s+r.present_days,0); const expected = rows.reduce((s,r)=>s+r.school_days,0);
  const days = dayInRange?[{date:today, expected:rows.length, present, absent:rows.length-present}]:[];
  return { from, to, days, students:rows };
}
function demoFuelReport() {
  const buses = demoDB.list('buses'); const fuel = demoDB.list('fuel_logs'); const trips = demoDB.list('trip_logs');
  const insts = demoDB.list('institutions');
  const instName = (id) => (insts.find(i=>i.id===id)||{}).short_name || 'Unassigned';
  const rows = buses.map(b => {
    const f = fuel.filter(x=>x.bus_id===b.id); const liters = f.reduce((s,x)=>s+Number(x.liters||0),0);
    const cost = f.reduce((s,x)=>s+Number(x.cost||0),0);
    const km = trips.filter(t=>t.bus_id===b.id && t.end_km!=null).reduce((s,t)=>s+(Number(t.end_km)-Number(t.start_km)),0);
    const last = f.map(x=>x.fuel_date).sort().slice(-1)[0]||null;
    return { id:b.id, registration_number:b.registration_number, institution_id:b.institution_id, institution:instName(b.institution_id),
      fills:f.length, liters, cost, km, mileage: liters>0?Math.round(km/liters*10)/10:null, last_fill:last };
  }).sort((a,b)=>b.liters-a.liters);
  const im = {};
  rows.forEach(r=>{ const k=r.institution_id||0; if(!im[k]) im[k]={institution_id:r.institution_id,institution:r.institution,buses:0,fills:0,liters:0,cost:0};
    im[k].buses++; im[k].fills+=r.fills; im[k].liters+=r.liters; im[k].cost+=r.cost; });
  return { rows, byInstitution: Object.values(im).sort((a,b)=>b.liters-a.liters) };
}
function demoBusFuel(busId) {
  const b = demoDB.list('buses').find(x=>x.id==busId)||{};
  const fills = demoDB.list('fuel_logs').filter(f=>f.bus_id==busId).sort((a,b)=>(a.fuel_date<b.fuel_date?1:-1));
  return { registration_number:b.registration_number, count:fills.length,
    totalLiters: Math.round(fills.reduce((s,f)=>s+Number(f.liters||0),0)*100)/100,
    totalCost: Math.round(fills.reduce((s,f)=>s+Number(f.cost||0),0)*100)/100,
    fills: fills.map(f=>({ ...f, driver_name:'Selvam' })) };
}


/* ============================================================
   REFERENCE CACHE  (id → label for dropdowns/tables)
   ============================================================ */
let REFS = { routes: [], buses: [], drivers: [], incharges: [], users: [], institutions: [] };
async function loadRefs() {
  try { REFS = await api.refs(); } catch { /* ignore */ }
  if (!REFS.institutions) REFS.institutions = [];
  try { REFS.users = (await api.listUsers()).items || []; } catch { REFS.users = []; }
}
const instLabel = (id) => { const i = (REFS.institutions||[]).find(x=>x.id==id); return i ? (i.short_name||i.name) : (id?'—':'Unassigned'); };
const busLabel = (id) => { const b = (REFS.buses||[]).find(x=>x.id==id); return b ? b.registration_number : '—'; };
const routeLabel = (id) => { const r = REFS.routes.find(x => x.id == id); return r ? r.route_code : (id ? '—' : 'Unassigned'); };

/* ============================================================
   ADMIN MODULE DEFINITIONS  (drives tables + forms generically)
   ============================================================ */
const MODULES = {
  institutions: { title:'Institutions', icon:'🏫', singular:'institution',
    columns:[ {k:'code',l:'Code',mono:1},{k:'name',l:'Name'},{k:'short_name',l:'Short name'} ],
    fields:[ {k:'code',l:'Code (e.g. INST-ENGG)',req:1},{k:'name',l:'Full name',req:1},{k:'short_name',l:'Short name'} ] },
  buses: { title:'Buses', icon:'🚌', singular:'bus',
    columns:[ {k:'registration_number',l:'Reg. number',mono:1},{k:'institution_id',l:'Institution',inst:1},{k:'vehicle_type',l:'Type'},{k:'capacity',l:'Seats'},
      {k:'route_id',l:'Route',route:1},{k:'fc_expiry',l:'FC expiry',date:1},{k:'status',l:'Status',tag:1} ],
    fields:[ {k:'registration_number',l:'Registration number',req:1},{k:'bus_code',l:'Bus code'},{k:'bus_name',l:'Bus display name'},
      {k:'institution_id',l:'Institution',type:'instref'},{k:'vehicle_type',l:'Vehicle type',type:'select',options:['bus','mini_bus','van']},
      {k:'manufacturer',l:'Manufacturer'},{k:'bus_model',l:'Model'},{k:'manufacturing_year',l:'Mfg. year',type:'number'},{k:'purchase_date',l:'Purchase date',type:'date'},
      {k:'capacity',l:'Seating capacity',type:'number'},{k:'fuel_type',l:'Fuel type',type:'select',options:['diesel','petrol','cng','electric']},
      {k:'chassis_no',l:'Chassis number'},{k:'engine_no',l:'Engine number'},{k:'bus_photo',l:'Bus photo',type:'file'},{k:'rc_book_file',l:'RC book',type:'file',accept:'image/*,application/pdf'},
      {k:'route_id',l:'Assign to route',type:'route'},{k:'current_odometer_km',l:'Current odometer (km)',type:'number'},
      {k:'ownership_type',l:'Ownership',type:'select',options:['owned','leased','contract']},
      {k:'gps_device_id',l:'GPS device ID'},{k:'gps_enabled',l:'GPS enabled',type:'bool'},
      {k:'insurance_no',l:'Insurance number'},{k:'insurance_company',l:'Insurance company'},{k:'insurance_expiry',l:'Insurance expiry',type:'date'},
      {k:'fc_number',l:'FC number'},{k:'fc_expiry',l:'FC expiry',type:'date'},
      {k:'permit_no',l:'Permit number'},{k:'permit_type',l:'Permit type'},{k:'permit_expiry',l:'Permit expiry',type:'date'},
      {k:'pollution_certificate_no',l:'PUC number'},{k:'puc_expiry',l:'PUC expiry',type:'date'},
      {k:'status',l:'Status',type:'select',options:['active','inactive','repair']} ] },
  drivers: { title:'Drivers', icon:'🪪', singular:'driver',
    columns:[ {k:'name',l:'Name'},{k:'employee_code',l:'Emp. code',mono:1},{k:'institution_id',l:'Institution',inst:1},{k:'phone',l:'Mobile',mono:1},
      {k:'license_number',l:'Licence no.',mono:1},{k:'license_expiry',l:'Licence expiry',date:1},{k:'status',l:'Status',tag:1} ],
    fields:[ {k:'name',l:'Full name',req:1},{k:'employee_code',l:'Employee code'},{k:'father_name',l:"Father's name"},
      {k:'date_of_birth',l:'Date of birth',type:'date'},{k:'gender',l:'Gender',type:'select',options:['male','female','other']},{k:'blood_group',l:'Blood group'},
      {k:'phone',l:'Primary mobile'},{k:'alternate_mobile',l:'Alternate mobile'},{k:'email',l:'Email'},{k:'aadhaar_no',l:'Aadhaar number'},{k:'photo',l:'Photo',type:'file'},
      {k:'institution_id',l:'Institution',type:'instref'},{k:'route_id',l:'Assign to route',type:'route'},
      {k:'current_address',l:'Present address',type:'textarea'},{k:'permanent_address',l:'Permanent address',type:'textarea'},
      {k:'native_place',l:'Native place'},{k:'district',l:'District'},{k:'state',l:'State'},{k:'pincode',l:'PIN code'},
      {k:'joining_date',l:'Joining date',type:'date'},{k:'employment_type',l:'Employment type',type:'select',options:['permanent','contract','temporary']},
      {k:'designation',l:'Designation'},{k:'experience_years',l:'Experience (years)',type:'number'},{k:'previous_employer',l:'Previous employer'},
      {k:'epf_applicable',l:'EPF applicable',type:'bool'},{k:'epf_uan_no',l:'UAN / EPF number'},{k:'esi_applicable',l:'ESI applicable',type:'bool'},{k:'esi_no',l:'ESI number'},
      {k:'license_number',l:'Licence number',req:1},{k:'license_type',l:'Licence type',type:'select',options:['LMV','HMV','Transport']},
      {k:'license_issue_date',l:'Licence issue date',type:'date'},{k:'license_expiry',l:'Licence expiry',type:'date'},
      {k:'badge_no',l:'Badge number'},{k:'badge_expiry_date',l:'Badge expiry',type:'date'},
      {k:'emergency_contact_name',l:'Emergency contact name'},{k:'emergency_contact_relation',l:'Relationship'},{k:'emergency_contact_no',l:'Emergency mobile'},
      {k:'status',l:'Status',type:'select',options:['active','leave','suspended','inactive']},
      {k:'daily_trips',l:'Trips per day (1–5)',type:'select',options:['1','2','3','4','5']},
      {k:'user_id',l:'Login account (driver)',type:'userref',role:'driver'} ] },
  students: { title:'Students', icon:'🎒', singular:'student',
    columns:[ {k:'student_id',l:'ID',mono:1},{k:'name',l:'Name'},{k:'institution_id',l:'Institution',inst:1},{k:'department',l:'Dept'},
      {k:'route_id',l:'Route',route:1},{k:'parent_mobile',l:'Parent',mono:1} ],
    fields:[ {k:'student_id',l:'Student ID',req:1},{k:'admission_no',l:'Admission number'},{k:'register_no',l:'Register / roll no.'},
      {k:'name',l:'Full name',req:1},{k:'date_of_birth',l:'Date of birth',type:'date'},{k:'gender',l:'Gender',type:'select',options:['male','female','other']},
      {k:'institution_id',l:'Institution',type:'instref'},{k:'department',l:'Department'},{k:'course',l:'Course / program'},
      {k:'year_of_study',l:'Study year',type:'number'},{k:'section',l:'Section'},{k:'class_grade',l:'Class / grade'},
      {k:'student_mobile',l:'Student mobile'},{k:'email',l:'Email'},{k:'blood_group',l:'Blood group'},{k:'photo',l:'Photo',type:'file'},
      {k:'parent_name',l:'Parent / guardian name'},{k:'parent_mobile',l:'Parent mobile'},{k:'alternate_mobile',l:'Alternate mobile'},{k:'guardian_phone',l:'Guardian phone'},
      {k:'address',l:'Home address',type:'textarea'},{k:'rfid_card',l:'RFID / smart-card'},
      {k:'route_id',l:'Route',type:'route'},{k:'stop_id',l:'Boarding stop',type:'stop'},
      {k:'parent_user_id',l:'Parent login',type:'userref',role:'parent'},
      {k:'status',l:'Status',type:'select',options:['active','inactive','completed']} ] },
  maintenance_logs: { title:'Maintenance', icon:'🔧', singular:'service record',
    columns:[ {k:'bus_id',l:'Bus',bus:1},{k:'service_date',l:'Serviced',date:1},{k:'service_type',l:'Work done'},
      {k:'cost',l:'Cost',money:1},{k:'odometer',l:'Odometer',mono:1},{k:'next_due_date',l:'Next due',date:1} ],
    fields:[ {k:'bus_id',l:'Bus',type:'busref',req:1},{k:'service_date',l:'Service date',type:'date',req:1},
      {k:'service_type',l:'Work done (e.g. oil change, brakes)'},{k:'cost',l:'Cost ₹',type:'number'},
      {k:'odometer',l:'Odometer (km)',type:'number'},{k:'next_due_date',l:'Next service due',type:'date'},
      {k:'notes',l:'Notes'} ] },
  tyres: { title:'Tyres', icon:'🛞', singular:'tyre',
    columns:[ {k:'bus_id',l:'Bus',bus:1},{k:'tyre_position',l:'Position'},{k:'tyre_brand',l:'Brand'},{k:'tyre_size',l:'Size'},
      {k:'condition_status',l:'Condition'},{k:'tyre_status',l:'Status',tag:1},{k:'current_km_run',l:'KM run',mono:1} ],
    fields:[ {k:'bus_id',l:'Bus',type:'busref',req:1},{k:'tyre_position',l:'Position (Front Left, Rear Right…)',req:1},
      {k:'tyre_brand',l:'Brand (MRF / Apollo / CEAT)',req:1},{k:'tyre_size',l:'Size (e.g. 10.00 R20)',req:1},
      {k:'year_of_make',l:'Year of make',type:'number'},{k:'tyre_quality',l:'Quality',type:'select',options:['original','second']},
      {k:'serial_no',l:'Serial number'},{k:'purchase_date',l:'Purchase date',type:'date'},{k:'purchase_price',l:'Purchase price ₹',type:'number'},
      {k:'fitted_date',l:'Fitted date',type:'date'},{k:'fitted_odometer_km',l:'Odometer when fitted',type:'number'},
      {k:'current_km_run',l:'Current KM run',type:'number'},{k:'expected_life_km',l:'Expected life (km)',type:'number'},
      {k:'condition_status',l:'Condition',type:'select',options:['new','good','average','worn']},
      {k:'tyre_status',l:'Status',type:'select',options:['active','replaced','retreaded','damaged']},
      {k:'remarks',l:'Remarks',type:'textarea'} ] },
};


/* ============================================================
   VIEW: LOGIN
   ============================================================ */
function viewLogin() {
  const demoFor = { admin:'admin@nadartms.in', executive:'executive@nadartms.in', institution:'institution@nadartms.in', incharge:'incharge@nadartms.in', driver:'driver@nadartms.in', parent:'parent@nadartms.in' };
  const s = el(`<div class="screen"><div class="login">
    <div class="login__brand">
      <div class="login__mark">Nadar TMHNU · Theni</div>
      <div class="login__title">Transport<br>System</div>
      <div class="login__sub">Sign in to your account.</div>
    </div>
    <label class="field"><span class="field__l">Login as</span>
      <select class="input" id="loginrole">
        <option value="admin">Admin</option>
        <option value="executive">Executive</option>
        <option value="institution">Institution incharge</option>
        <option value="incharge" selected>Bus incharge</option>
        <option value="driver">Driver</option>
        <option value="parent">Parent</option>
      </select></label>
    <label class="field"><span class="field__l">Email</span>
      <input class="input" id="email" type="email" value="incharge@nadartms.in" autocomplete="username"/></label>
    <label class="field"><span class="field__l">Password</span>
      <input class="input" id="password" type="password" value="password123" autocomplete="current-password"/></label>
    <div class="err" id="err"></div>
    <button class="btn btn--block" id="signin">Sign in</button>
    <div class="login__hint"><b>Demo accounts</b> — password <span class="mono">password123</span><br>
      admin · executive · incharge · parent · driver <span class="mono">@nadartms.in</span><br>
      <span style="opacity:.7">Build <b>v25</b> · driver trips 1–5 with lock · driver trips report + PDF</span></div>
  </div></div>`);
  s.querySelector('#loginrole').addEventListener('change', (e) => {
    s.querySelector('#email').value = demoFor[e.target.value] || '';
  });
  const err = s.querySelector('#err');
  const go = async () => { err.textContent=''; const btn=s.querySelector('#signin'); btn.textContent='Signing in…';
    try { const { token, user } = await api.login(s.querySelector('#email').value.trim(), s.querySelector('#password').value);
      store.token=token; store.user=user; await afterLogin(); }
    catch(e){ err.textContent=e.message; btn.textContent='Sign in'; } };
  s.querySelector('#signin').addEventListener('click', go);
  s.querySelector('#password').addEventListener('keydown', e=>{ if(e.key==='Enter') go(); });
  render(s);
}

async function afterLogin() { if (store.user.role === 'admin') await loadRefs(); await flushOutbox(); route(); }

/* ============================================================
   VIEW: INCHARGE — attendance (with offline outbox + location)
   ============================================================ */
async function viewIncharge(shift) {
  currentShift = shift || currentShift || 'morning';
  render(loading('Loading your trip…'));
  let trip, data;
  let myRoutes = [];
  try { const t = await api.todayTrip(currentShift, viewIncharge._route); trip = t.trip; myRoutes = t.routes || [];
    viewIncharge._route = trip.route_id; data = await api.roster(trip.id, currentShift); }
  catch (e) {
    const s = message(`No ${currentShift} trip`, e.message, true);
    const sw = el(`<div style="display:flex;gap:8px;justify-content:center;margin-top:14px">
      <button class="btn btn--sm ${currentShift==='morning'?'':'btn--ghost'}" data-sh="morning">Morning</button>
      <button class="btn btn--sm ${currentShift==='evening'?'':'btn--ghost'}" data-sh="evening">Evening</button></div>`);
    sw.querySelectorAll('[data-sh]').forEach(b=>b.addEventListener('click',()=>viewIncharge(b.dataset.sh)));
    s.querySelector('.login__brand').after(sw);
    return render(s);
  }

  const today = new Date().toLocaleDateString('en-IN',{ weekday:'short', day:'numeric', month:'short' });
  const pending = outbox.size;
  const s = el(`<div class="screen incharge-screen">
    <div class="topbar"><div class="topbar__who">Incharge · <b>${esc(store.user.name)}</b></div>
      <button class="signout" id="out">Sign out</button></div>
    <div class="blind">
      <div class="blind__eyebrow"><span class="dot"></span> ${demoMode?'Demo':'Live'} ${pending?'· '+pending+' to sync':''}</div>
      <div class="blind__row"><span class="blind__code">${esc(trip.route_code)}</span>
        <span class="blind__dest">${esc(currentShift==='evening'?trip.destination:trip.origin)} → ${esc(currentShift==='evening'?trip.origin:trip.destination)}</span></div>
      <div class="blind__meta"><span>${currentShift==='evening'?'🌙 Evening (return)':'☀ Morning (pickup)'}</span>
        <span>Bus <b>${esc(trip.registration_number||'—')}</b></span>
        <span>Driver <b>${esc(trip.driver_name||'—')}</b></span><span><b>${today}</b></span></div>
      <div class="shift-tabs" style="gap:8px;flex-wrap:wrap">
        <select class="fselect" id="sel-shift" style="flex:1;min-width:120px">
          <option value="morning" ${currentShift==='morning'?'selected':''}>☀ Morning</option>
          <option value="evening" ${currentShift==='evening'?'selected':''}>🌙 Evening</option></select>
        <select class="fselect" id="sel-route" style="flex:2;min-width:170px">
          ${myRoutes.map(r=>`<option value="${r.id}" ${r.id==trip.route_id?'selected':''}>${esc(r.route_code)} — ${esc(r.route_name)}</option>`).join('')}</select>
        <select class="fselect" id="sel-stop" style="flex:2;min-width:150px">
          <option value="">All stops</option>
          ${data.stops.map(st=>`<option value="${st.id}" ${st.id==viewIncharge._stop?'selected':''}>${esc(st.stop_name)}</option>`).join('')}</select>
      </div>
    </div>
    <div class="tallies">
      <div class="tally tally--present"><div class="tally__n" id="tp">0</div><div class="tally__l">Boarded</div></div>
      <div class="tally tally--absent"><div class="tally__n" id="ta">0</div><div class="tally__l">Not yet</div></div>
      <div class="tally tally--total"><div class="tally__n" id="tt">0</div><div class="tally__l">Total</div></div>
    </div>
    <div class="roster"><div class="roster__grab"></div><div id="stops"></div></div>
    <div class="actionbar"><div class="actionbar__prog">
      <div class="actionbar__bar"><div class="actionbar__fill" id="fill" style="width:0%"></div></div>
      <div class="actionbar__txt"><b id="pc">0</b> of <span id="pt">0</span> boarded${pending?` · <b>${pending}</b> queued`:''}</div></div>
      <button class="btn" id="submit">Submit</button></div></div>`);
  s.querySelector('#sel-shift').addEventListener('change', e=>viewIncharge(e.target.value));
  s.querySelector('#sel-route').addEventListener('change', e=>{ viewIncharge._route = e.target.value; viewIncharge._stop=''; viewIncharge(currentShift); });
  s.querySelector('#sel-stop').addEventListener('change', e=>{ viewIncharge._stop = e.target.value;
    s.querySelectorAll('.stop').forEach(el2=>{ el2.style.display = (!e.target.value || el2.dataset.sid==e.target.value) ? '' : 'none'; }); });

  const stopsEl = s.querySelector('#stops'); const state = {};
  data.stops.forEach(st => st.students.forEach(x => state[x.id] = x.status));
  data.stops.forEach((stop, i) => {
    const sec = el(`<div class="stop" data-sid="${stop.id}" style="${viewIncharge._stop && viewIncharge._stop!=stop.id?'display:none':''}"><div class="stop__head"><span class="stop__node"></span>
      <span class="stop__name">${esc(stop.stop_name)}</span>
      <span class="stop__time mono">${esc((stop.scheduled_time||'').slice(0,5))}</span>
      <button class="stop__all" data-stop="${stop.id}">All in</button></div>
      <div class="students" id="st-${stop.id}"></div></div>`);
    const list = sec.querySelector(`#st-${stop.id}`);
    stop.students.forEach(st => {
      const row = el(`<button class="srow ${state[st.id]==='present'?'is-present':''}" data-id="${st.id}">
        <span class="srow__check">✓</span><span style="flex:1">
        <span class="srow__name">${esc(st.name)}</span><br>
        <span class="srow__id mono">${esc(st.student_id)} · ${esc(st.class_grade||'')}</span></span>
        <span class="srow__time">Boarded</span></button>`);
      row.addEventListener('click', () => set(st.id, stop.id, state[st.id]==='present'?'absent':'present', row));
      list.appendChild(row);
    });
    sec.querySelector('.stop__all').addEventListener('click', async () => {
      for (const st of stop.students) if (state[st.id] !== 'present') await set(st.id, stop.id, 'present', list.querySelector(`[data-id="${st.id}"]`));
      pushHere(stop);  // update bus position to this stop
      toast(`All boarded at ${stop.stop_name}`);
    });
    stopsEl.appendChild(sec);
  });

  async function set(id, stopId, status, row) {
    state[id] = status; row.classList.toggle('is-present', status==='present'); refresh();
    const r = await api.mark(trip.id, id, stopId, status);
    if (r.queued) toast('Saved offline — will sync');
  }
  function pushHere(stop) {
    if (navigator.geolocation && !demoMode) navigator.geolocation.getCurrentPosition(
      p => api.pushLocation(trip.id, p.coords.latitude, p.coords.longitude, stop.id),
      () => api.pushLocation(trip.id, stop.latitude||0, stop.longitude||0, stop.id));
    else api.pushLocation(trip.id, stop.latitude||0, stop.longitude||0, stop.id);
  }
  function refresh() {
    const total = Object.keys(state).length, present = Object.values(state).filter(v=>v==='present').length;
    s.querySelector('#tp').textContent=present; s.querySelector('#ta').textContent=total-present; s.querySelector('#tt').textContent=total;
    s.querySelector('#pc').textContent=present; s.querySelector('#pt').textContent=total;
    s.querySelector('#fill').style.width=(total?present/total*100:0)+'%';
    data.stops.forEach((stop,i)=>{ const n=stopsEl.children[i];
      const all=stop.students.length&&stop.students.every(x=>state[x.id]==='present');
      const some=stop.students.some(x=>state[x.id]==='present');
      n.classList.toggle('stop--done',all); n.classList.toggle('stop--active',!all&&some); });
  }
  refresh();
  s.querySelector('#submit').addEventListener('click', async () => { await api.submit(trip.id);
    toast(`Attendance submitted · ${Object.values(state).filter(v=>v==='present').length} boarded`); });
  s.querySelector('#out').addEventListener('click', signOut);
  render(s);
  setTimeout(checkNotifications, 600);
}

/* ============================================================
   VIEW: DRIVER — trip start/end (odometer) + diesel logging
   ============================================================ */
async function viewDriver() {
  render(loading('Loading…'));
  let me, buses, open, logs, assignments;
  try {
    me = await api.driverMe();
    assignments = me.assignments || []; open = me.open; logs = me.logs || { trips:[], fuel:[] };
    try { buses = (await api.driverBuses()).items; } catch { buses = []; }
  } catch (e) { return render(message('Driver tools unavailable', e.message, true)); }
  const busOpts = (sel) => buses.map(b=>`<option value="${b.id}" ${b.id==sel?'selected':''}>${esc(b.registration_number)}${b.route_code?` · ${esc(b.route_code)}`:''}</option>`).join('');
  const today = new Date().toISOString().slice(0,10);
  const tval = (d) => d ? new Date(d).toLocaleString('en-IN',{ day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' }) : '—';
  const myBus = (assignments[0] || {}).bus_id;
  const todayTrips = me.today || {};
  const assignLine = assignments.length
    ? assignments.map(a=>`${esc(a.route_code||'—')} · ${esc(a.registration_number||'no bus')}`).filter((v,i,arr)=>arr.indexOf(v)===i).join(' · ')
    : 'No route assigned to you yet — ask the admin to assign you.';

  // Trip 1..N (N set by admin on the driver record, default 2)
  const nTrips = Math.min(5, Math.max(1, Number(me.driver && me.driver.daily_trips) || 2));
  const tripKeys = Array.from({length:nTrips}, (_,i)=>'trip'+(i+1));
  const tripLabel = (k) => 'Trip ' + k.replace('trip','');
  const tripState = (k) => { const t = todayTrips[k]; return !t ? '' : (t.end_time ? ' — ✓ completed' : ' — ● running'); };
  if (!viewDriver._sel || !tripKeys.includes(viewDriver._sel)) viewDriver._sel = tripKeys.find(k=>todayTrips[k] && !todayTrips[k].end_time) || tripKeys.find(k=>!todayTrips[k]) || tripKeys[0];
  const sel = viewDriver._sel;

  const a0 = assignments[0] || {};
  const tripCard = (k) => {
    const t = todayTrips[k];
    const dest = a0.destination || '';
    let body;
    if (t && t.end_time) {
      const dist = (t.end_km!=null && t.start_km!=null) ? (t.end_km - t.start_km) + ' km' : '';
      body = `<div class="dline" style="color:var(--present)">✓ ${tripLabel(k)} completed — opening <b class="mono">${esc(t.start_km)}</b> → closing <b class="mono">${esc(t.end_km)}</b> ${dist?`· <b>${dist}</b>`:''}</div>
        <div class="dline muted">A completed trip cannot be entered again.</div>`;
    } else if (t) {
      body = `<div class="dline">● Started ${tval(t.start_time)} · opening km <b class="mono">${esc(t.start_km)}</b> · bus <b class="mono">${esc(t.registration_number||'')}</b></div>
        <label class="flabel"><span>Closing kilometer (at the stop)</span><input class="finput" data-endkm="${k}" type="number" inputmode="numeric" placeholder="e.g. ${Number(t.start_km)+30}"/></label>
        <label class="flabel"><span>Stop / destination reached</span><input class="finput" data-endstop="${k}" type="text" value="${esc(dest)}"/></label>
        <button class="btn btn--block" data-end="${k}" data-id="${t.id}" data-startkm="${t.start_km}">Enter closing km · finish ${tripLabel(k).toLowerCase()}</button>`;
    } else {
      body = `<div class="dline muted">Route: <b>${esc(a0.route_code||'—')}</b> ${esc(a0.origin||'')} ⇄ ${esc(a0.destination||'')}</div>
        <label class="flabel"><span>Bus</span><select class="fselect" data-bus="${k}">${busOpts(a0.bus_id||myBus)}</select></label>
        <label class="flabel"><span>Opening kilometer</span><input class="finput" data-startkm="${k}" type="number" inputmode="numeric" placeholder="odometer reading"/></label>
        <button class="btn btn--block" data-start="${k}">Start ${tripLabel(k).toLowerCase()}</button>`;
    }
    return `<div class="dcard"><div class="dcard__h">${tripLabel(k)} of ${nTrips} today</div>${body}</div>`;
  };

  const s = el(`<div class="screen driver-screen">
    <div class="topbar"><div class="topbar__who">Driver · <b>${esc(store.user.name)}</b></div>
      <button class="signout" id="out">Sign out</button></div>
    <div class="blind"><div class="blind__eyebrow"><span class="dot"></span> ${demoMode?'Demo':'Live'} · trip log</div>
      <div class="blind__row" style="align-items:center;gap:14px">
        ${me.driver && me.driver.photo ? `<img src="${esc(me.driver.photo)}" alt="photo" style="width:56px;height:56px;object-fit:cover;border-radius:50%;border:2px solid var(--marigold)"/>` : ''}
        <span class="blind__dest" style="font-size:26px">Driver duty</span></div>
      <div class="blind__meta"><span>Your route ${assignments.length?'':'·'} <b>${assignLine}</b></span></div></div>

    <div class="driver-body">
      <div class="dcard">
        <div class="dcard__h">Select trip</div>
        <select class="fselect" id="trip-sel" style="width:100%">
          ${tripKeys.map(k=>`<option value="${k}" ${k===sel?'selected':''}>${tripLabel(k)}${tripState(k)}</option>`).join('')}
        </select>
      </div>
      ${tripCard(sel)}

      <div class="dcard">
        <div class="dcard__h">Recent trips</div>
        <div class="tablewrap"><table class="tbl"><thead><tr><th>Date</th><th>Trip</th><th>Bus</th><th>Opening km</th><th>Closing km</th><th>Distance</th><th>To</th></tr></thead><tbody>
        ${logs.trips.length?logs.trips.map(t=>`<tr><td class="mono">${esc((t.log_date||'').slice(0,10))}</td><td>${esc((t.shift||'—').replace('trip','Trip '))}</td><td class="mono">${esc(t.registration_number||'')}</td>
          <td class="mono">${esc(t.start_km??'—')}</td><td class="mono">${esc(t.end_km??'—')}</td>
          <td class="mono">${(t.end_km!=null&&t.start_km!=null)?(t.end_km-t.start_km)+' km':'—'}</td><td>${esc(t.end_stop||'—')}</td></tr>`).join(''):'<tr><td colspan="7" class="muted">No trips yet.</td></tr>'}
        </tbody></table></div>
      </div>
    </div></div>`);

  s.querySelector('#out').addEventListener('click', signOut);
  s.querySelector('#trip-sel').addEventListener('change', e=>{ viewDriver._sel = e.target.value; viewDriver(); });
  s.querySelectorAll('[data-start]').forEach(btn => btn.addEventListener('click', async () => {
    const shift = btn.dataset.start;
    const bus_id = s.querySelector(`[data-bus="${shift}"]`).value;
    const start_km = s.querySelector(`[data-startkm="${shift}"]`).value;
    if (!start_km) return toast('Enter the opening kilometer.');
    try { await api.startTrip({ bus_id, start_km, shift }); toast(`${shift.replace('trip','Trip ')} started`); viewDriver(); } catch(e){ toast(e.message); }
  }));
  s.querySelectorAll('[data-end]').forEach(btn => btn.addEventListener('click', async () => {
    const shift = btn.dataset.end;
    const end_km = s.querySelector(`[data-endkm="${shift}"]`).value;
    const end_stop = (s.querySelector(`[data-endstop="${shift}"]`)||{}).value || '';
    if (!end_km) return toast('Enter the closing kilometer.');
    if (Number(end_km) < Number(btn.dataset.startkm)) return toast('Closing km cannot be less than opening km.');
    try { await api.endTrip({ id: btn.dataset.id, end_km, end_stop }); toast(`${shift.replace('trip','Trip ')} finished — locked`); viewDriver(); } catch(e){ toast(e.message); }
  }));
  render(s);
}

/* ============================================================
   VIEW: PARENT — track the bus + child attendance
   ============================================================ */
async function viewParent() {
  render(loading('Loading your child…'));
  let d; try { d = await api.parent(); } catch (e) { return render(message('Tracking unavailable', e.message, true)); }
  const c = d.child; const hereName = d.location?.stop_name;
  const stopsHtml = (d.stops||[]).map(st => {
    const here = st.stop_name === hereName; const seq = st.sequence;
    const hereSeq = (d.stops.find(x => x.stop_name === hereName)||{}).sequence || 0;
    const cls = here ? 'here' : (seq < hereSeq ? 'done' : '');
    return `<div class="tstop ${cls}"><span class="tstop__node"></span>
      <div class="tstop__n">${esc(st.stop_name)}</div>
      <div class="tstop__t mono">${esc((st.scheduled_time||'').slice(0,5))}${here?' · bus here now':''}</div></div>`;
  }).join('');
  const present = d.attendance?.status === 'present';
  const s = el(`<div class="screen">
    <div class="topbar"><div class="topbar__who">Parent · <b>${esc(store.user.name)}</b></div>
      <button class="signout" id="out">Sign out</button></div>
    <div class="blind"><div class="blind__eyebrow"><span class="dot"></span> ${demoMode?'Demo':'Live'} tracking</div>
      <div class="blind__row"><span class="blind__code">${esc(c.route_code||'—')}</span>
        <span class="blind__dest">${esc(c.name)}</span></div>
      <div class="blind__meta"><span>Class <b>${esc(c.class_grade||'—')}</b></span>
        <span>Boards at <b>${esc(c.stop_name||'—')}</b></span></div></div>
    <div style="background:var(--paper);flex:1;padding:18px 16px 40px">
      <div class="card" style="margin-bottom:16px;display:flex;align-items:center;gap:14px">
        <div style="width:46px;height:46px;border-radius:50%;display:grid;place-items:center;font-size:22px;background:${present?'var(--present-soft)':'#f0eee8'}">${present?'✅':'🕗'}</div>
        <div><div class="card__l">Today's status</div>
          <div style="font-family:Oswald;font-size:24px;font-weight:600;color:${present?'var(--present)':'var(--text-dim)'}">${present?'On the bus':'Not boarded yet'}</div></div>
      </div>
      <div class="track__map">
        <div class="blind__eyebrow"><span class="dot"></span> Bus position</div>
        <div style="font-family:Oswald;font-size:20px;color:var(--marigold);margin-top:6px">
          ${hereName?('At '+esc(hereName)):'Waiting to start'}</div>
        <div class="track__line">${stopsHtml||'<div class="tstop__t">No trip scheduled today.</div>'}</div>
        <div class="blind__meta"><span>Updated <b>${d.location?new Date(d.location.recorded_at).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}):'—'}</b></span></div>
      </div>
      <p style="color:var(--text-dim);font-size:12px;margin-top:12px">Live GPS pin on a real map needs a Google Maps API key — the stop line above is driven by the bus's last reported position.</p>
    </div></div>`);
  s.querySelector('#out').addEventListener('click', signOut);
  render(s);
  setTimeout(checkNotifications, 600);
}

/* ============================================================
   VIEW: ADMIN CONSOLE (desktop, responsive) + sub-sections
   ============================================================ */
let adminSection = 'dashboard';
let RO = false;  // read-only mode (executive)
let INSTMODE = false;  // institution incharge: students entry + bus-incharge assign only

async function viewInstitution() {
  let items = [];
  try { items = (await api.assignments()).items || []; } catch (e) {}
  const s = el(`<div class="screen">
    <div class="topbar"><div class="topbar__who">Institution incharge · <b>${esc(store.user.name)}</b></div>
      <button class="signout" id="out">Sign out</button></div>
    <div class="blind"><div class="blind__eyebrow"><span class="dot"></span> ${demoMode?'Demo':'Live'} · view only</div>
      <div class="blind__row"><span class="blind__dest" style="font-size:24px">Routes & staff</span></div>
      <div class="blind__meta"><span>You can view driver, bus and route details. You cannot change them.</span></div></div>
    <div class="main__body" style="max-width:1000px;margin:0 auto">
      <div class="section-h">Assigned routes</div>
      <div class="tablewrap"><table class="tbl"><thead><tr><th>Route</th><th>Session</th><th>Bus no.</th><th>Driver</th><th>Bus incharge</th></tr></thead>
      <tbody>${items.length?items.map(a=>`<tr>
        <td><b>${esc(a.route_code||'—')}</b> ${esc(a.route_name||'')}</td>
        <td>${esc(a.shift||'—')}</td>
        <td class="mono">${esc(a.registration_number||'—')}</td>
        <td>${esc(a.driver_name||'—')}</td>
        <td>${esc(a.incharge_name||'—')}</td></tr>`).join(''):'<tr><td colspan="5" class="muted">No routes assigned yet.</td></tr>'}
      </tbody></table></div>
    </div></div>`);
  s.querySelector('#out').addEventListener('click', signOut);
  render(s);
}

async function viewAdmin() {
  if (!REFS.routes.length) await loadRefs();
  const EXEC = store.user.role === 'executive';
  const INST = store.user.role === 'institution';
  RO = EXEC; INSTMODE = INST;
  if (EXEC && !['dashboard','reports','diesel','maintenance_logs','tyres','alerts'].includes(adminSection)) adminSection = 'dashboard';
  if (!EXEC && !INST && adminSection === 'students') adminSection = 'dashboard';   // students entry moved to institution incharge
  if (INST && !['dashboard','students','users','assign','routes','buses','drivers'].includes(adminSection)) adminSection = 'dashboard';
  let alertCount = 0; try { alertCount = (await api.alerts(30)).count; } catch {}
  const nav = (id, ic, label, badge) => `<button class="nav ${adminSection===id?'is-on':''}" data-sec="${id}">
    <span class="nav__ic">${ic}</span><span class="nav__label">${label}</span>${badge?`<span class="nav__badge">${badge}</span>`:''}</button>`;
  const entryNav = EXEC ? '' : INST ? `
      ${nav('students','🎒','Students')}
      ${nav('users','🔑','Bus incharge logins')}
      ${nav('assign','🔗','Assign bus incharge')}
      ${nav('routes','🛣️','Routes (view)')}
      ${nav('buses','🚌','Buses (view)')}
      ${nav('drivers','🪪','Drivers (view)')}` : `
      ${nav('institutions','🏫','Institutions')}
      ${nav('buses','🚌','Buses')}
      ${nav('drivers','🪪','Drivers')}
      ${nav('users','🔑','Logins')}
      ${nav('routes','🛣️','Routes & stops')}
      ${nav('assign','🔗','Assign route')}`;
  const reportNav = INST ? '' : `
      ${nav('reports','📋','Reports')}
      ${nav('diesel','⛽','Diesel usage')}
      ${nav('maintenance_logs','🔧','Maintenance')}
      ${nav('tyres','🛞','Tyres')}
      ${nav('alerts','⚠️','FC alerts', alertCount||'')}`;
  const s = el(`<div class="console">
    <aside class="side">
      <div class="side__brand"><div class="login__mark">Nadar TMHNU · Theni</div><div class="blind__dest">${EXEC?'Executive':INST?'Institution':'Control Room'}</div></div>
      ${nav('dashboard','📊','Dashboard')}
      ${entryNav}
      ${reportNav}
      <div class="side__foot">${(EXEC||INST)?'':nav('incharge','🚍','Open attendance')}
        <button class="nav" id="out"><span class="nav__ic">↩</span><span class="nav__label">Sign out</span></button></div>
    </aside>
    <main class="main"><div id="main"></div></main></div>`);
  if (INST) setTimeout(checkNotifications, 600);
  s.querySelectorAll('[data-sec]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.sec === 'incharge') { demoMode = demoMode; return viewIncharge(); }
    adminSection = b.dataset.sec; s.querySelectorAll('.nav').forEach(n=>n.classList.remove('is-on')); b.classList.add('is-on');
    renderSection(s.querySelector('#main'));
  }));
  s.querySelector('#out').addEventListener('click', signOut);
  render(s);
  renderSection(s.querySelector('#main'));
}

function head(title, sub, actionHtml) {
  return `<div class="main__head"><div><div class="main__title">${esc(title)}</div>
    ${sub?`<div class="main__sub">${esc(sub)}</div>`:''}</div><div>${actionHtml||''}</div></div>`;
}

async function renderSection(mount) {
  mount.innerHTML = '<div class="main__body"><div class="empty">Loading…</div></div>';
  try {
    if (adminSection === 'dashboard') return await (INSTMODE ? renderInstDashboard(mount) : renderDashboard(mount));
    if (adminSection === 'routes')    return await renderRoutes(mount);
    if (adminSection === 'assign')    return await renderAssign(mount);
    if (adminSection === 'reports')   return await renderReports(mount);
    if (adminSection === 'users')     return await renderUsers(mount);
    if (adminSection === 'diesel')    return await renderDiesel(mount);
    if (adminSection === 'alerts')    return await renderAlerts(mount);
    return await renderModule(mount, adminSection);  // buses / drivers / students
  } catch (e) {
    mount.innerHTML = `<div class="main__body"><div class="empty">
      <div class="empty__ic">⚠️</div><p>${esc(e.message || 'Something went wrong.')}</p>
      <p class="muted" style="font-size:12.5px">If this mentions a missing table or column, reload the database: <span class="mono">mysql -u root -p &lt; db/schema.sql</span></p></div></div>`;
  }
}

/* ---- Dashboard ---- */
function donutSVG(active, total, color) {
  const r = 52, c = 2 * Math.PI * r, frac = total ? active / total : 0;
  return `<svg viewBox="0 0 140 140" width="128" height="128">
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="#E6ECF0" stroke-width="16"/>
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="${color}" stroke-width="16"
      stroke-dasharray="${(frac*c).toFixed(1)} ${c.toFixed(1)}" stroke-linecap="round" transform="rotate(-90 70 70)"/>
    <text x="70" y="68" text-anchor="middle" font-size="30" font-weight="700" fill="#0E2A3B">${active}</text>
    <text x="70" y="88" text-anchor="middle" font-size="11" fill="#5A6B76">of ${total}</text></svg>`;
}
function barsSVG(rows) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return rows.map(r => `<div style="display:flex;align-items:center;gap:10px;margin:7px 0">
    <div style="width:130px;font-size:12.5px;color:#33454f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.label)}</div>
    <div style="flex:1;background:#E6ECF0;border-radius:6px;height:18px"><div style="width:${(r.value/max*100).toFixed(0)}%;background:var(--marigold);height:18px;border-radius:6px;min-width:2px"></div></div>
    <div class="mono" style="width:28px;text-align:right">${r.value}</div></div>`).join('') || '<p class="muted">No routes yet.</p>';
}
async function renderDashboard(mount) {
  const [d, drivers, buses, routes] = await Promise.all([
    api.dashboard(), api.listRes('drivers').then(r=>r.items||[]), api.listRes('buses').then(r=>r.items||[]), api.listRes('routes').then(r=>r.items||[]),
  ]);
  const dActive = drivers.filter(x=>(x.status||'active')==='active').length, dRest = drivers.length - dActive;
  const bActive = buses.filter(x=>(x.status||'active')==='active').length, bRest = buses.length - bActive;
  const insts = REFS.institutions || [];
  const instRows = insts.map(i=>({ id:i.id, label:i.short_name||i.name, value: routes.filter(r=>r.institution_id==i.id).length }));
  const pill = s => s==='running'?'<span class="pill pill--run">Running</span>':s==='completed'?'<span class="pill pill--done">Completed</span>':'<span class="pill pill--sched">Scheduled</span>';
  mount.innerHTML = head('Dashboard', 'Live overview for today' + (demoMode?' · demo data':'')) + `<div class="main__body">
    <div class="cards">
      <div class="card"><div class="card__l">Active buses</div><div class="card__n">${d.stats.activeBuses}</div></div>
      <div class="card"><div class="card__l">Students</div><div class="card__n">${d.stats.students}</div></div>
      <div class="card"><div class="card__l">Routes</div><div class="card__n card__n--amber">${d.stats.routes}</div></div>
      <div class="card"><div class="card__l">Boarded today</div><div class="card__n card__n--green">${d.stats.presentToday}</div></div>
    </div>
    <div class="section-h">Visual overview <span style="font-weight:400;font-size:12.5px;color:var(--text-dim);text-transform:none;letter-spacing:0">— click a chart for details</span></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-bottom:8px">
      <div class="card" id="ch-drivers" style="cursor:pointer;text-align:center">
        <div class="card__l" style="margin-bottom:8px">Drivers — active</div>${donutSVG(dActive, drivers.length, '#2E9E6B')}
        <div class="muted" style="font-size:12px;margin-top:6px">${dActive} active · ${dRest} not active</div></div>
      <div class="card" id="ch-buses" style="cursor:pointer;text-align:center">
        <div class="card__l" style="margin-bottom:8px">Buses — active</div>${donutSVG(bActive, buses.length, '#F4A521')}
        <div class="muted" style="font-size:12px;margin-top:6px">${bActive} active · ${bRest} not active</div></div>
      <div class="card" style="grid-column:span 1;min-width:260px">
        <div class="card__l" style="margin-bottom:10px">Routes by institution</div><div id="ch-insts">${barsSVG(instRows)}</div></div>
    </div>
    <div class="section-h">Today's trips</div>
    <div class="tablewrap"><table class="tbl"><thead><tr><th>Route</th><th>Bus</th><th>Driver</th><th>Incharge</th><th>Status</th></tr></thead>
    <tbody>${(d.trips||[]).map(t=>`<tr><td><b>${esc(t.route_code)}</b> · ${esc(t.route_name||'')}</td>
      <td class="mono">${esc(t.registration_number||'—')}</td><td>${esc(t.driver_name||'—')}</td>
      <td>${esc(t.incharge_name||'—')}</td><td>${pill(t.status)}</td></tr>`).join('')||'<tr><td colspan="5" class="muted">No trips today.</td></tr>'}</tbody></table></div>
  </div>`;
  mount.querySelector('#ch-drivers').addEventListener('click', ()=>chartDetail('Drivers',
    ['Name','Status','Route','Institution'], drivers.map(x=>[x.name, x.status||'active', routeLabel(x.route_id), instLabel(x.institution_id)])));
  mount.querySelector('#ch-buses').addEventListener('click', ()=>chartDetail('Buses',
    ['Bus','Status','Institution','Route'], buses.map(x=>[x.registration_number, x.status||'active', instLabel(x.institution_id), routeLabel(x.route_id)])));
  mount.querySelectorAll('#ch-insts > div').forEach((bar, i) => { const row = instRows[i]; if (!row) return;
    bar.style.cursor='pointer'; bar.addEventListener('click', ()=>chartDetail(row.label+' — routes',
      ['Route','Origin → Destination'], routes.filter(r=>r.institution_id==row.id).map(r=>[r.route_code+' '+(r.route_name||''), (r.origin||'')+' → '+(r.destination||'')]))); });
}
// Show a popup with any new assignment notifications for this user
async function checkNotifications() {
  if (!store.user) return;
  let items = []; try { items = (await api.notifications()).items || []; } catch { return; }
  if (!items.length) return;
  const seenKey = 'tms_notif_seen_' + store.user.id;
  const lastSeen = Number(localStorage.getItem(seenKey) || 0);
  const fresh = items.filter(n => Number(n.id) > lastSeen);
  if (!fresh.length) return;
  localStorage.setItem(seenKey, String(Math.max(...items.map(n=>Number(n.id)))));
  const bg = el(`<div class="modal-bg"><div class="modal" style="max-width:520px">
    <div class="modal__head"><div class="modal__title">🔔 Route assignment update</div><button class="icon-btn" id="x">✕</button></div>
    <div class="modal__body">${fresh.map(n=>`<div class="alert-card" style="margin-bottom:10px"><div class="alert-card__ic">🚌</div>
      <div class="alert-card__main"><div class="alert-card__t">${esc(n.message)}</div>
      <div class="alert-card__s muted">${esc((n.created_at||'').slice(0,10))}</div></div></div>`).join('')}</div>
    <div class="modal__foot"><button class="btn btn--sm" id="ok">OK</button></div></div></div>`);
  const close=()=>bg.remove(); bg.addEventListener('click',e=>{if(e.target===bg)close();});
  bg.querySelector('#x').addEventListener('click',close); bg.querySelector('#ok').addEventListener('click',close);
  document.body.appendChild(bg);
}

// Printable PDF of the last-run report (attendance / absentees / fuel / distance / maintenance)
function reportPdf() {
  const L = renderReports._last; if (!L) return toast('Run a report first.');
  const d = L.data;
  const money = (n)=>'₹'+Math.round(n||0).toLocaleString('en-IN');
  const T = (head, rows) => `<table><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.length?rows.map(r=>`<tr>${r.map(c=>`<td>${c==null||c===''?'—':c}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${head.length}">No data.</td></tr>`}</tbody></table>`;
  const H2 = (t)=>`<h2>${t}</h2>`;
  let title = '', body = '', range = '';
  if (L.type==='attendance') {
    title = 'Attendance Register'; range = fmtDate(d.date) + (d.shift?` · ${d.shift}`:' · both shifts');
    const s = d.summary;
    body = `<p class="tot"><b>${s.total}</b> students · <b>${s.present}</b> present · <b>${s.absent}</b> absent · <b>${s.rate}%</b> attendance</p>` +
      T(['#','ID','Name','Institution','Class','Route','Stop','Status'],
        d.rows.map((r,i)=>[i+1,r.student_id,r.name,r.institution||'',r.class_grade||'',r.route_code||'',r.stop_name||'',r.status]));
  } else if (L.type==='absentees') {
    title = 'Absentee Report'; range = `${fmtDate(d.from)} → ${fmtDate(d.to)}`;
    body = H2('Day-wise') + T(['Date','Expected','Present','Absent'], d.days.map(x=>[fmtDate(x.date),x.expected,x.present,x.absent])) +
      H2('By student (most absences first)') + T(['Name','Institution','Class','Route','School days','Present','Absent'],
        d.students.map(r=>[r.name,r.institution||'',r.class_grade||'',r.route_code||'',r.school_days,r.present_days,r.absent_days]));
  } else if (L.type==='fuel') {
    title = 'Fuel Usage Report'; range = `${fmtDate(d.from)} → ${fmtDate(d.to)}`;
    body = H2('Day-wise') + T(['Date','Fills','Litres','Cost'], d.days.map(x=>[fmtDate(x.date),x.fills,x.liters.toFixed(1)+' L',money(x.cost)])) +
      H2('By institution') + T(['Institution','Fills','Litres','Cost'], d.byInstitution.map(g=>[g.institution,g.fills,g.liters.toFixed(1)+' L',money(g.cost)])) +
      H2('By bus') + T(['Bus','Institution','Fills','Litres','Cost'], d.byBus.map(b=>[b.registration_number,b.institution||'',b.fills,b.liters.toFixed(1)+' L',money(b.cost)]));
  } else if (L.type==='distance') {
    title = 'Distance Travelled Report'; range = `${fmtDate(d.from)} → ${fmtDate(d.to)}`;
    body = H2('Day-wise') + T(['Date','Trips','Distance'], d.days.map(x=>[fmtDate(x.date),x.trips,x.km.toLocaleString('en-IN')+' km'])) +
      H2('By bus') + T(['Bus','Institution','Trips','Distance'], d.byBus.map(b=>[b.registration_number,b.institution||'',b.trips,b.km.toLocaleString('en-IN')+' km'])) +
      H2('By institution') + T(['Institution','Trips','Distance'], d.byInstitution.map(g=>[g.institution,g.trips,g.km.toLocaleString('en-IN')+' km']));
  } else if (L.type==='maintenance') {
    title = 'Maintenance / Spare Parts Report'; range = `${fmtDate(d.from)} → ${fmtDate(d.to)}`;
    body = H2('Service records') + T(['Date','Bus','Institution','Work done','Cost','Odometer','Notes'],
        d.records.map(r=>[fmtDate(r.service_date),r.registration_number||'',r.institution||'',r.service_type||'',money(r.cost),r.odometer!=null?Number(r.odometer).toLocaleString('en-IN'):'—',r.notes||''])) +
      H2('Amount by bus') + T(['Bus','Institution','Jobs','Amount'], d.byBus.map(b=>[b.registration_number,b.institution||'',b.jobs,money(b.cost)])) +
      H2('Amount by institution') + T(['Institution','Jobs','Amount'], d.byInstitution.map(g=>[g.institution,g.jobs,money(g.cost)]));
  } else if (L.type==='drivertrips') {
    title = 'Driver Trips Report'; range = `${fmtDate(d.from)} → ${fmtDate(d.to)}`;
    body = H2('Trips per driver') + T(['Driver','Trips taken','Completed','Days worked','Distance'],
        d.byDriver.map(r=>[r.driver_name||'—',r.trips,r.completed,r.days,r.km.toLocaleString('en-IN')+' km'])) +
      H2('Every trip') + T(['Date','Trip','Driver','Bus','Opening km','Closing km','Distance','To'],
        d.records.map(r=>[fmtDate(r.log_date),(r.shift||'—').replace('trip','Trip '),r.driver_name||'—',r.registration_number||'—',r.start_km??'—',r.end_km??'—',r.km!=null?r.km+' km':'—',r.end_stop||'—']));
  } else return toast('Unknown report type.');
  const inst = d.institutionId ? ` · ${instLabel(d.institutionId)}` : ' · all institutions';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
    body{font-family:Arial;margin:26px;color:#13202b;font-size:12px}h1{font-size:19px;margin:0 0 2px}
    h2{font-size:13px;margin:18px 0 4px;border-bottom:2px solid #F4A521;padding-bottom:3px}
    .head{border-bottom:3px solid #0E2A3B;padding-bottom:8px;margin-bottom:8px}.muted{color:#637480;font-size:11px}
    .tot{font-size:12.5px}table{width:100%;border-collapse:collapse;margin-top:4px}
    th,td{border:1px solid #d8dee3;padding:4px 7px;text-align:left;font-size:11px}th{background:#f1f4f6}
    @media print{body{margin:10mm}}</style></head><body>
    <div class="head"><h1>Nadar TMHNU · Theni — ${title}</h1>
      <div class="muted">${range}${inst} · generated ${new Date().toLocaleDateString('en-IN')}</div></div>
    ${body}
    <script>window.onload=function(){setTimeout(function(){window.print();},350);};<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to save the PDF.');
  w.document.open(); w.document.write(html); w.document.close();
  toast('Choose "Save as PDF" in the print dialog');
}

// Printable driver profile (with photo) → user saves as PDF
function driverProfilePdf(d) {
  if (!d) return;
  const row = (l, v) => `<tr><td>${l}</td><td>${v==null||v===''?'—':String(v)}</td></tr>`;
  const sec = (t) => `<tr class="sec"><td colspan="2">${t}</td></tr>`;
  const photo = d.photo ? `<img src="${d.photo}" alt="photo" style="width:110px;height:130px;object-fit:cover;border:2px solid #0E2A3B;border-radius:6px"/>` : '<div style="width:110px;height:130px;border:2px dashed #C9D2D8;border-radius:6px;display:flex;align-items:center;justify-content:center;color:#8a99a3;font-size:11px">No photo</div>';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Driver profile — ${d.name||''}</title><style>
    body{font-family:Arial;margin:30px;color:#13202b}h1{font-size:20px;margin:0}
    .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #0E2A3B;padding-bottom:12px;margin-bottom:14px}
    .muted{color:#637480;font-size:11px}table{border-collapse:collapse;width:100%}
    td{border:1px solid #d8dee3;padding:6px 9px;font-size:12px}td:first-child{background:#f6f8f9;font-weight:bold;width:34%}
    tr.sec td{background:#0E2A3B;color:#fff;font-weight:bold;font-size:12px;letter-spacing:.4px}
    @media print{body{margin:10mm}}</style></head><body>
    <div class="head"><div><h1>Driver Profile — ${d.name||''}</h1>
      <div class="muted">Nadar TMHNU · Theni · ${d.employee_code?('Employee '+d.employee_code+' · '):''}${instLabel(d.institution_id)}</div></div>${photo}</div>
    <table>
      ${sec('Personal')}
      ${row('Full name', d.name)}${row("Father's name", d.father_name)}${row('Date of birth', d.date_of_birth)}
      ${row('Gender', d.gender)}${row('Blood group', d.blood_group)}${row('Aadhaar number', d.aadhaar_no)}
      ${sec('Contact')}
      ${row('Mobile', d.phone)}${row('Alternate mobile', d.alternate_mobile)}${row('Email', d.email)}
      ${row('Present address', d.current_address)}${row('Permanent address', d.permanent_address)}
      ${row('Native place', d.native_place)}${row('District', d.district)}${row('State', d.state)}${row('PIN code', d.pincode)}
      ${sec('Employment')}
      ${row('Employee code', d.employee_code)}${row('Institution', instLabel(d.institution_id))}${row('Designation', d.designation)}
      ${row('Joining date', d.joining_date)}${row('Employment type', d.employment_type)}${row('Experience (years)', d.experience_years)}
      ${row('Previous employer', d.previous_employer)}${row('EPF / UAN', d.epf_applicable?('Yes'+(d.epf_uan_no?' · '+d.epf_uan_no:'')):'No')}
      ${row('ESI', d.esi_applicable?('Yes'+(d.esi_no?' · '+d.esi_no:'')):'No')}${row('Assigned route', routeLabel(d.route_id))}${row('Status', d.status)}
      ${sec('Licence & badge')}
      ${row('Licence number', d.license_number)}${row('Licence type', d.license_type)}
      ${row('Licence issue date', d.license_issue_date)}${row('Licence expiry', d.license_expiry)}
      ${row('Badge number', d.badge_no)}${row('Badge expiry', d.badge_expiry_date)}
      ${sec('Emergency contact')}
      ${row('Name', d.emergency_contact_name)}${row('Relationship', d.emergency_contact_relation)}${row('Mobile', d.emergency_contact_no)}
    </table>
    <script>window.onload=function(){setTimeout(function(){window.print();},400);};<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to save the PDF.');
  w.document.open(); w.document.write(html); w.document.close();
  toast('Choose "Save as PDF" in the print dialog');
}

// Printable bus profile (with photo) → user saves as PDF
function busProfilePdf(b) {
  if (!b) return;
  const row = (l, v) => `<tr><td>${l}</td><td>${v==null||v===''?'—':String(v)}</td></tr>`;
  const sec = (t) => `<tr class="sec"><td colspan="2">${t}</td></tr>`;
  const photo = b.bus_photo ? `<img src="${b.bus_photo}" alt="bus" style="width:170px;height:120px;object-fit:cover;border:2px solid #0E2A3B;border-radius:6px"/>` : '<div style="width:170px;height:120px;border:2px dashed #C9D2D8;border-radius:6px;display:flex;align-items:center;justify-content:center;color:#8a99a3;font-size:11px">No photo</div>';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Bus profile — ${b.registration_number||''}</title><style>
    body{font-family:Arial;margin:30px;color:#13202b}h1{font-size:20px;margin:0}
    .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #0E2A3B;padding-bottom:12px;margin-bottom:14px}
    .muted{color:#637480;font-size:11px}table{border-collapse:collapse;width:100%}
    td{border:1px solid #d8dee3;padding:6px 9px;font-size:12px}td:first-child{background:#f6f8f9;font-weight:bold;width:34%}
    tr.sec td{background:#0E2A3B;color:#fff;font-weight:bold;font-size:12px;letter-spacing:.4px}
    @media print{body{margin:10mm}}</style></head><body>
    <div class="head"><div><h1>Bus Profile — ${b.registration_number||''}</h1>
      <div class="muted">Nadar TMHNU · Theni · ${instLabel(b.institution_id)}</div></div>${photo}</div>
    <table>
      ${sec('Vehicle')}
      ${row('Registration number', b.registration_number)}${row('Bus code', b.bus_code)}${row('Display name', b.bus_name)}
      ${row('Type', b.vehicle_type)}${row('Manufacturer', b.manufacturer)}${row('Model', b.bus_model)}
      ${row('Manufacturing year', b.manufacturing_year)}${row('Purchase date', b.purchase_date)}${row('Fuel type', b.fuel_type)}
      ${row('Seating capacity', b.capacity)}${row('Chassis number', b.chassis_no)}${row('Engine number', b.engine_no)}
      ${row('Ownership', b.ownership_type)}${row('Current odometer', b.current_odometer_km?Number(b.current_odometer_km).toLocaleString('en-IN')+' km':'—')}
      ${sec('Operation')}
      ${row('Institution', instLabel(b.institution_id))}${row('Assigned route', routeLabel(b.route_id))}${row('Status', b.status)}
      ${row('GPS device', b.gps_device_id)}${row('GPS enabled', (b.gps_enabled==1||b.gps_enabled===true)?'Yes':'No')}
      ${sec('Documents & compliance')}
      ${row('FC number', b.fc_number)}${row('FC expiry', b.fc_expiry)}
      ${row('Insurance number', b.insurance_no)}${row('Insurance company', b.insurance_company)}${row('Insurance expiry', b.insurance_expiry)}
      ${row('Permit number', b.permit_no)}${row('Permit type', b.permit_type)}${row('Permit expiry', b.permit_expiry)}
      ${row('PUC number', b.pollution_certificate_no)}${row('PUC expiry', b.puc_expiry)}
    </table>
    <script>window.onload=function(){setTimeout(function(){window.print();},400);};<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to save the PDF.');
  w.document.open(); w.document.write(html); w.document.close();
  toast('Choose "Save as PDF" in the print dialog');
}

// Institution incharge dashboard: buses allotted vs running + route-wise students
async function renderInstDashboard(mount) {
  const inst = store.user.institution_id || '';
  const filt = inst ? { institution_id: inst } : undefined;
  const [buses, routes, students] = await Promise.all([
    api.listRes('buses', filt).then(r=>r.items||[]),
    api.listRes('routes', filt).then(r=>r.items||[]),
    api.listRes('students', filt).then(r=>r.items||[]),
  ]);
  const allotted = buses.filter(b=>b.route_id).length;
  const running = buses.filter(b=>(b.status||'active')==='active').length;
  const routeRows = routes.map(r=>({ id:r.id, label:(r.route_code||'')+' '+(r.route_name||''), value: students.filter(s=>s.route_id==r.id).length }));
  mount.innerHTML = head('Dashboard', instLabel(inst) + ' — buses, routes and students at a glance') + `<div class="main__body">
    <div class="cards">
      <div class="card"><div class="card__l">Total buses</div><div class="card__n">${buses.length}</div></div>
      <div class="card"><div class="card__l">Buses allotted</div><div class="card__n card__n--amber">${allotted}</div></div>
      <div class="card"><div class="card__l">Buses running</div><div class="card__n card__n--green">${running}</div></div>
      <div class="card"><div class="card__l">Students</div><div class="card__n">${students.length}</div></div>
    </div>
    <div class="section-h">Charts <span style="font-weight:400;font-size:12.5px;color:var(--text-dim);text-transform:none;letter-spacing:0">— click for details</span></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px">
      <div class="card" id="ich-allot" style="cursor:pointer;text-align:center">
        <div class="card__l" style="margin-bottom:8px">Buses allotted to routes</div>${donutSVG(allotted, buses.length, '#F4A521')}
        <div class="muted" style="font-size:12px;margin-top:6px">${allotted} allotted · ${buses.length-allotted} unallotted</div></div>
      <div class="card" id="ich-run" style="cursor:pointer;text-align:center">
        <div class="card__l" style="margin-bottom:8px">Buses running (active)</div>${donutSVG(running, buses.length, '#2E9E6B')}
        <div class="muted" style="font-size:12px;margin-top:6px">${running} running · ${buses.length-running} not running</div></div>
      <div class="card" style="min-width:260px">
        <div class="card__l" style="margin-bottom:10px">Route-wise students</div><div id="ich-routes">${barsSVG(routeRows)}</div></div>
    </div>
  </div>`;
  mount.querySelector('#ich-allot').addEventListener('click', ()=>chartDetail('Buses — allotment',
    ['Bus','Route','Status'], buses.map(b=>[b.registration_number, b.route_id?routeLabel(b.route_id):'Not allotted', b.status||'active'])));
  mount.querySelector('#ich-run').addEventListener('click', ()=>chartDetail('Buses — running status',
    ['Bus','Status','Route'], buses.map(b=>[b.registration_number, b.status||'active', routeLabel(b.route_id)])));
  mount.querySelectorAll('#ich-routes > div').forEach((bar, i) => { const row = routeRows[i]; if (!row) return;
    bar.style.cursor='pointer'; bar.addEventListener('click', ()=>chartDetail(row.label+' — students',
      ['Student','Class','Stop'], students.filter(s=>s.route_id==row.id).map(s=>[s.name, s.class_grade||'—', s.stop_id||'—']))); });
}

function chartDetail(title, header, rows) {
  const bg = el(`<div class="modal-bg"><div class="modal" style="max-width:640px">
    <div class="modal__head"><div class="modal__title">${esc(title)}</div><button class="icon-btn" id="x">✕</button></div>
    <div class="modal__body"><div class="tablewrap"><table class="tbl"><thead><tr>${header.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c==null?'—':String(c))}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${header.length}" class="muted">No records.</td></tr>`}</tbody></table></div></div>
    <div class="modal__foot"><button class="btn btn--sm" id="ok">Close</button></div></div></div>`);
  const close=()=>bg.remove(); bg.addEventListener('click',e=>{if(e.target===bg)close();});
  bg.querySelector('#x').addEventListener('click',close); bg.querySelector('#ok').addEventListener('click',close);
  document.body.appendChild(bg);
}

/* ---- Generic entry module (buses / drivers / students) ---- */
async function renderModule(mount, key) {
  const M0 = MODULES[key];
  // Institution incharge sees drivers as name + mobile only
  const M = (INSTMODE && key === 'drivers')
    ? { ...M0, columns: [ {k:'name',l:'Driver name'},{k:'phone',l:'Mobile',mono:1},{k:'route_id',l:'Route',route:1} ] }
    : M0;
  const canEdit = RO ? false : (INSTMODE ? key === 'students' : true);
  const myInst = INSTMODE ? (store.user.institution_id || '') : '';
  const canFilter = !INSTMODE && ['buses','drivers','students'].includes(key) && (REFS.institutions||[]).length;
  renderModule._f = renderModule._f || {};
  const instFilter = INSTMODE ? myInst : (renderModule._f[key] || '');
  const { items } = await api.listRes(key, instFilter ? { institution_id: instFilter } : undefined);
  const cell = (it, c) => c.route ? esc(routeLabel(it[c.k]))
    : c.inst ? esc(instLabel(it[c.k]))
    : c.bus ? `<span class="mono">${esc(busLabel(it[c.k]))}</span>`
    : c.money ? (it[c.k]?'₹'+Number(it[c.k]).toLocaleString('en-IN'):'—')
    : c.date ? esc(fmtDate(it[c.k]))
    : c.tag ? `<span class="tag ${it[c.k]==='active'?'tag--ok':it[c.k]==='repair'?'tag--rep':'tag--off'}">${esc(it[c.k]||'—')}</span>`
    : c.mono ? `<span class="mono">${esc(it[c.k]??'—')}</span>` : esc(it[c.k]??'—');
  const filterBar = canFilter ? `<select class="fselect" id="instf" style="max-width:280px;min-height:42px;margin-bottom:14px">
      <option value="">All institutions</option>
      ${(REFS.institutions||[]).map(i=>`<option value="${i.id}" ${i.id==instFilter?'selected':''}>${esc(i.short_name||i.name)}</option>`).join('')}
    </select>` : '';
  const showPdf = ['drivers','buses'].includes(key) && !INSTMODE;
  const showActions = canEdit || showPdf;
  mount.innerHTML = head(M.title, `${items.length} ${items.length===1?M.singular:M.title.toLowerCase()}${instFilter?' · '+esc(instLabel(instFilter)):''}`,
    canEdit?`<button class="btn btn--sm" id="add">+ Add ${esc(M.singular)}</button>`:'') + `<div class="main__body">
    ${filterBar}
    ${items.length?`<div class="tablewrap"><table class="tbl"><thead><tr>
      ${M.columns.map(c=>`<th>${esc(c.l)}</th>`).join('')}${showActions?'<th></th>':''}</tr></thead><tbody>
      ${items.map(it=>`<tr>${M.columns.map(c=>`<td>${cell(it,c)}</td>`).join('')}
        ${showActions?`<td><div class="row-actions">
          ${showPdf?`<button class="icon-btn" data-pdf="${it.id}" title="Profile PDF">🖨</button>`:''}
          ${canEdit?`<button class="icon-btn" data-edit="${it.id}" aria-label="Edit">✎</button>
          <button class="icon-btn icon-btn--danger" data-del="${it.id}" aria-label="Delete">🗑</button>`:''}
        </div></td>`:''}</tr>`).join('')}</tbody></table></div>`
    : `<div class="empty"><div class="empty__ic">${M.icon}</div><p>No ${M.title.toLowerCase()}${instFilter?' for this institution':''} yet.</p></div>`}
  </div>`;
  mount.querySelectorAll('[data-pdf]').forEach(b => b.addEventListener('click', () => (key==='buses'?busProfilePdf:driverProfilePdf)(items.find(x=>x.id==b.dataset.pdf))));
  mount.querySelector('#instf')?.addEventListener('change', (e) => { renderModule._f[key] = e.target.value; renderSection(mount); });
  mount.querySelector('#add')?.addEventListener('click', () => openForm(key, INSTMODE ? { institution_id: store.user.institution_id } : undefined));
  mount.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openForm(key, items.find(x=>x.id==b.dataset.edit))));
  mount.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Delete this record?')) return;
    try { await api.delRes(key, b.dataset.del); toast('Deleted'); renderSection(mount); }
    catch(e){ toast(e.message); }
  }));
}

/* ---- Add/Edit modal form ---- */
function fieldInput(f, val) {
  const v = val ?? '';
  if (f.type === 'select') return `<select class="fselect" name="${f.k}">${f.options.map(o=>`<option ${o===v?'selected':''}>${o}</option>`).join('')}</select>`;
  if (f.type === 'route') return `<select class="fselect" name="${f.k}"><option value="">Unassigned</option>${REFS.routes.map(r=>`<option value="${r.id}" ${r.id==v?'selected':''}>${esc(r.route_code)} — ${esc(r.route_name)}</option>`).join('')}</select>`;
  if (f.type === 'stop') { const stops = (demoMode?demoDB.list('stops'):[]); return `<select class="fselect" name="${f.k}"><option value="">—</option>${stops.map(st=>`<option value="${st.id}" ${st.id==v?'selected':''}>${esc(st.stop_name)}</option>`).join('')}</select>`; }
  if (f.type === 'userref') {
    const list = (REFS.users || []).filter(u => u.role === f.role);
    const opts = list.map(u=>`<option value="${u.id}" ${u.id==v?'selected':''}>${esc(u.name)} — ${esc(u.email)}</option>`).join('');
    return `<select class="fselect" name="${f.k}"><option value="">Not linked${list.length?'':' · create a login first'}</option>${opts}</select>`;
  }
  if (f.type === 'instref') {
    const opts = (REFS.institutions || []).map(i=>`<option value="${i.id}" ${i.id==v?'selected':''}>${esc(i.short_name||i.name)}</option>`).join('');
    return `<select class="fselect" name="${f.k}"><option value="">Unassigned</option>${opts}</select>`;
  }
  if (f.type === 'busref') {
    const opts = (REFS.buses || []).map(b=>`<option value="${b.id}" ${b.id==v?'selected':''}>${esc(b.registration_number)}</option>`).join('');
    return `<select class="fselect" name="${f.k}"><option value="">—</option>${opts}</select>`;
  }
  if (f.type === 'textarea') return `<textarea class="finput" name="${f.k}" rows="2" style="resize:vertical">${esc(v||'')}</textarea>`;
  if (f.type === 'file') return `<div>
      <input type="file" data-upload="${f.k}" accept="${f.accept||'image/*'}" style="font-size:13px"/>
      <input type="hidden" name="${f.k}" value="${esc(v||'')}"/>
      <div class="upload-status" data-for="${f.k}" style="font-size:12px;color:var(--text-dim);margin-top:4px">${v?`Current: <a href="${esc(v)}" target="_blank">view file</a>`:'No file uploaded'}</div>
    </div>`;
  if (f.type === 'bool') return `<select class="fselect" name="${f.k}"><option value="0" ${!v||v=='0'?'selected':''}>No</option><option value="1" ${v==1||v=='1'||v===true?'selected':''}>Yes</option></select>`;
  const type = f.type==='number'?'number':f.type==='date'?'date':'text';
  return `<input class="finput" name="${f.k}" type="${type}" value="${esc(v)}" ${f.req?'required':''}/>`;
}
function openForm(key, item) {
  const M = MODULES[key]; const editing = !!(item && item.id);
  if (!demoMode && !navigator.onLine) return toast('You are offline — entry needs a connection.');
  const bg = el(`<div class="modal-bg"><div class="modal">
    <div class="modal__head"><div class="modal__title">${editing?'Edit':'Add'} ${esc(M.singular)}</div>
      <button class="icon-btn" id="x" aria-label="Close">✕</button></div>
    <div class="modal__body"><div class="form-grid">
      ${M.fields.map(f=>`<label class="flabel ${f.type==='date'||f.type==='select'?'':''}"><span>${esc(f.l)}${f.req?' *':''}</span>${fieldInput(f, item?.[f.k])}</label>`).join('')}
    </div><div class="err" id="ferr" style="text-align:left;margin-top:10px"></div></div>
    <div class="modal__foot"><button class="btn btn--sm btn--line" id="cancel">Cancel</button>
      <button class="btn btn--sm" id="save">${editing?'Save changes':'Add '+esc(M.singular)}</button></div>
  </div></div>`);
  const close = () => bg.remove();
  bg.addEventListener('click', e => { if (e.target === bg) close(); });
  bg.querySelector('#x').addEventListener('click', close);
  bg.querySelector('#cancel').addEventListener('click', close);
  bg.querySelector('#save').addEventListener('click', async () => {
    const data = {}; M.fields.forEach(f => { const inp = bg.querySelector(`[name="${f.k}"]`); data[f.k] = inp.value; });
    const missing = M.fields.find(f => f.req && !data[f.k]);
    if (missing) { bg.querySelector('#ferr').textContent = `${missing.l} is required.`; return; }
    try { await api.saveRes(key, data, item?.id); toast(editing?'Saved':'Added'); close();
      renderSection(document.querySelector('#main')); }
    catch(e){ bg.querySelector('#ferr').textContent = e.message; }
  });
  document.body.appendChild(bg);
}

/* ---- Routes & stops ---- */
async function renderRoutes(mount) {
  if (!REFS.institutions || !REFS.institutions.length) { try { await loadRefs(); } catch {} }
  const canEdit = !RO && !INSTMODE;
  renderRoutes._f = renderRoutes._f || '';
  const instFilter = INSTMODE ? (store.user.institution_id || '') : renderRoutes._f;
  let { items: routes } = await api.listRes('routes', instFilter ? { institution_id: instFilter } : undefined);
  const canFilter = !INSTMODE && (REFS.institutions||[]).length;
  const filterBar = canFilter ? `<select class="fselect" id="rinstf" style="max-width:280px;min-height:42px;margin-bottom:14px">
      <option value="">All institutions</option>
      ${(REFS.institutions||[]).map(i=>`<option value="${i.id}" ${i.id==instFilter?'selected':''}>${esc(i.short_name||i.name)}</option>`).join('')}
    </select>` : '';
  mount.innerHTML = head('Routes & stops', `${routes.length} route(s)${canEdit?' · click a route to manage its stops':' · view only'}`,
    canEdit?`<button class="btn btn--sm" id="addr">+ Add route</button>`:'') + `<div class="main__body">
    ${filterBar}
    ${routes.map(r=>`<div class="card" style="margin-bottom:12px">
      <div style="display:flex;align-items:center;gap:12px">
        <div style="flex:1"><div style="font-family:Oswald;font-size:18px;font-weight:600">${esc(r.route_code)} · ${esc(r.route_name)}</div>
          <div class="muted" style="font-size:13px">${esc(r.origin)} → ${esc(r.destination)} · ${esc(r.total_distance||0)} km · <b style="color:var(--ink-2)">${esc(instLabel(r.institution_id))}</b></div></div>
        ${canEdit?`<button class="btn btn--sm btn--line" data-stops="${r.id}">Manage stops</button>
        <button class="icon-btn" data-er="${r.id}" aria-label="Edit">✎</button>
        <button class="icon-btn icon-btn--danger" data-dr="${r.id}" aria-label="Delete">🗑</button>`:''}
      </div><div id="stops-${r.id}"></div></div>`).join('') || `<div class="empty"><div class="empty__ic">🛣️</div><p>No routes${instFilter?' for this institution':''} yet.</p></div>`}
  </div>`;
  mount.querySelector('#rinstf')?.addEventListener('change', (e)=>{ renderRoutes._f = e.target.value; renderSection(mount); });
  mount.querySelector('#addr')?.addEventListener('click', () => openRouteForm());
  mount.querySelectorAll('[data-er]').forEach(b=>b.addEventListener('click',()=>openRouteForm(routes.find(x=>x.id==b.dataset.er))));
  mount.querySelectorAll('[data-dr]').forEach(b=>b.addEventListener('click',async()=>{ if(!confirm('Delete route and its stops?'))return; await api.delRes('routes',b.dataset.dr); toast('Deleted'); renderSection(mount); }));
  mount.querySelectorAll('[data-stops]').forEach(b=>b.addEventListener('click',()=>toggleStops(b.dataset.stops, mount)));
}
function openRouteForm(item) {
  if (!demoMode && !navigator.onLine) return toast('You are offline — entry needs a connection.');
  const F = [ {k:'route_code',l:'Route code',req:1},{k:'route_name',l:'Route name',req:1},
    {k:'institution_id',l:'Institution',type:'instref'},
    {k:'origin',l:'Origin',req:1},{k:'destination',l:'Destination',req:1},{k:'total_distance',l:'Distance (km)',type:'number'} ];
  modalForm('route', F, item, async (data, id) => { await api.saveRes('routes', data, id); });
}
async function toggleStops(routeId, mount) {
  const box = mount.querySelector(`#stops-${routeId}`);
  if (box.dataset.open) { box.innerHTML=''; box.dataset.open=''; return; }
  box.dataset.open = '1';
  const { items } = await api.listRes('stops', { route_id: routeId });
  box.innerHTML = `<div style="margin-top:12px;border-top:1px solid var(--paper-2);padding-top:12px">
    <div class="tablewrap"><table class="tbl"><thead><tr><th>#</th><th>Stop</th><th>Time</th><th></th></tr></thead><tbody>
    ${items.sort((a,b)=>a.sequence-b.sequence).map(st=>`<tr><td class="mono">${st.sequence}</td><td>${esc(st.stop_name)}</td>
      <td class="mono">${esc((st.scheduled_time||'').slice(0,5))}</td>
      <td><div class="row-actions"><button class="icon-btn" data-es="${st.id}" aria-label="Edit">✎</button>
      <button class="icon-btn icon-btn--danger" data-ds="${st.id}" aria-label="Delete">🗑</button></div></td></tr>`).join('')
      || '<tr><td colspan="4" class="muted">No stops yet.</td></tr>'}</tbody></table></div>
    <button class="btn btn--sm" id="adds-${routeId}" style="margin-top:10px">+ Add stop</button></div>`;
  box.querySelector(`#adds-${routeId}`).addEventListener('click', () => openStopForm(routeId, null, mount, items.length+1));
  box.querySelectorAll('[data-es]').forEach(b=>b.addEventListener('click',()=>openStopForm(routeId, items.find(x=>x.id==b.dataset.es), mount)));
  box.querySelectorAll('[data-ds]').forEach(b=>b.addEventListener('click',async()=>{ if(!confirm('Delete stop?'))return; await api.delRes('stops',b.dataset.ds); box.dataset.open=''; toggleStops(routeId, mount); }));
}
function openStopForm(routeId, item, mount, nextSeq) {
  if (!demoMode && !navigator.onLine) return toast('You are offline — entry needs a connection.');
  const F = [ {k:'stop_name',l:'Stop name',req:1},{k:'sequence',l:'Sequence',type:'number',req:1},
    {k:'scheduled_time',l:'Scheduled time (HH:MM)'},{k:'latitude',l:'Latitude'},{k:'longitude',l:'Longitude'} ];
  const seed = item || { sequence: nextSeq || 1 };
  modalForm('stop', F, seed, async (data, id) => { data.route_id = routeId; await api.saveRes('stops', data, id||item?.id); },
    () => { const b = mount.querySelector(`#stops-${routeId}`); b.dataset.open=''; toggleStops(routeId, mount); });
}

/* ---- Assign route — STANDING (semester-long) bus + driver + incharge ---- */
/* ---- Logins / user accounts ---- */
const ROLE_LABEL = { admin:'Admin', executive:'Executive', institution:'Institution incharge', incharge:'Bus incharge', driver:'Driver', parent:'Parent' };
async function renderUsers(mount) {
  if (!REFS.institutions || !REFS.institutions.length) { try { await loadRefs(); } catch {} }
  let { items } = await api.listUsers();
  if (INSTMODE) items = items.filter(u=>u.role==='incharge' && String(u.institution_id)===String(store.user.institution_id));
  renderUsers._f = renderUsers._f || '';
  const rf = INSTMODE ? '' : renderUsers._f;
  const shown = rf ? items.filter(u=>String(u.institution_id)===String(rf)) : items;
  const tag = (r) => `<span class="tag ${r==='admin'?'tag--rep':r==='driver'?'tag--ok':'tag--off'}">${esc(ROLE_LABEL[r]||r)}</span>`;
  const filterBar = (!INSTMODE && (REFS.institutions||[]).length) ? `<select class="fselect" id="uinstf" style="max-width:280px;min-height:42px;margin:-4px 0 14px">
      <option value="">All institutions</option>
      ${(REFS.institutions||[]).map(i=>`<option value="${i.id}" ${i.id==rf?'selected':''}>${esc(i.short_name||i.name)}</option>`).join('')}
    </select>` : '';
  const title = INSTMODE ? 'Bus incharge logins' : 'Logins';
  const sub = INSTMODE ? `Create the email + password each bus incharge of ${esc(instLabel(store.user.institution_id))} signs in with`
    : 'Create logins for executives, institution incharges, drivers and parents (bus incharges are created by each institution incharge)';
  mount.innerHTML = head(title, sub,
    `<button class="btn btn--sm" id="add">+ Add login</button>`) + `<div class="main__body">
    <p style="color:var(--text-dim);font-size:13px;margin:-6px 0 14px">
      A <b>bus incharge</b>, <b>driver</b> or <b>parent</b> can only sign in if they have a login here, and each belongs to an institution.
      Incharge logins appear in <b>Assign route</b>; driver/parent logins are linked on the Drivers/Students screens.</p>
    ${filterBar}
    <div class="tablewrap"><table class="tbl"><thead><tr><th>Name</th><th>Email (user id)</th><th>Institution</th><th>Phone</th><th>Role</th><th></th></tr></thead><tbody>
    ${shown.map(u=>`<tr><td><b>${esc(u.name)}</b></td><td class="mono">${esc(u.email)}</td>
      <td>${esc(u.role==='admin'?'—':instLabel(u.institution_id))}</td>
      <td class="mono">${esc(u.phone||'—')}</td><td>${tag(u.role)}</td>
      <td><div class="row-actions">
        <button class="icon-btn" data-edit="${u.id}" title="Edit / reset password">✎</button>
        <button class="icon-btn icon-btn--danger" data-del="${u.id}" title="Delete">🗑</button>
      </div></td></tr>`).join('')}
    </tbody></table></div></div>`;
  mount.querySelector('#uinstf')?.addEventListener('change',(e)=>{ renderUsers._f=e.target.value; renderSection(mount); });
  mount.querySelector('#add').addEventListener('click', () => openUserForm());
  mount.querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>openUserForm(items.find(u=>u.id==b.dataset.edit))));
  mount.querySelectorAll('[data-del]').forEach(b=>b.addEventListener('click',async()=>{
    if(!confirm('Delete this login? The person will no longer be able to sign in.'))return;
    try { await api.delUser(b.dataset.del); toast('Login deleted'); await loadRefs(); renderSection(mount); } catch(e){ toast(e.message); }
  }));
}
function openUserForm(item) {
  const editing = !!item;
  if (!demoMode && !navigator.onLine) return toast('You are offline — creating a login needs a connection.');
  const roles = INSTMODE ? ['incharge'] : ['executive','institution','driver','parent','admin'];
  const bg = el(`<div class="modal-bg"><div class="modal">
    <div class="modal__head"><div class="modal__title">${editing?'Edit login':'Add login'}</div>
      <button class="icon-btn" id="x">✕</button></div>
    <div class="modal__body"><div class="form-grid">
      <label class="flabel"><span>Full name *</span><input class="finput" name="name" value="${esc(item?.name||'')}"/></label>
      <label class="flabel"><span>Role *</span><select class="fselect" name="role">${roles.map(r=>`<option value="${r}" ${item?.role===r?'selected':''}>${ROLE_LABEL[r]}</option>`).join('')}</select></label>
      <label class="flabel"><span>Email (user id) *</span><input class="finput" name="email" type="email" value="${esc(item?.email||'')}"/></label>
      <label class="flabel"><span>Phone</span><input class="finput" name="phone" value="${esc(item?.phone||'')}"/></label>
      ${INSTMODE?`<input type="hidden" name="institution_id" value="${esc(store.user.institution_id||'')}"/>`:`<label class="flabel"><span>Institution</span><select class="fselect" name="institution_id">
        <option value="">Unassigned</option>
        ${(REFS.institutions||[]).map(i=>`<option value="${i.id}" ${item?.institution_id==i.id?'selected':''}>${esc(i.short_name||i.name)}</option>`).join('')}
      </select></label>`}
      <label class="flabel full"><span>Password ${editing?'(leave blank to keep current)':'*'}</span>
        <input class="finput" name="password" type="text" placeholder="${editing?'•••••• unchanged':'set a password'}"/></label>
    </div><div class="err" id="ferr" style="text-align:left;margin-top:10px"></div></div>
    <div class="modal__foot"><button class="btn btn--sm btn--line" id="cancel">Cancel</button>
      <button class="btn btn--sm" id="save">${editing?'Save changes':'Create login'}</button></div>
  </div></div>`);
  const close=()=>bg.remove();
  bg.addEventListener('click',e=>{if(e.target===bg)close();});
  bg.querySelector('#x').addEventListener('click',close); bg.querySelector('#cancel').addEventListener('click',close);
  bg.querySelector('#save').addEventListener('click', async () => {
    const data = ['name','email','phone','role','password','institution_id'].reduce((o,k)=>(o[k]=bg.querySelector(`[name="${k}"]`).value.trim(),o),{});
    if (!data.name || !data.email || !data.role) { bg.querySelector('#ferr').textContent='Name, email and role are required.'; return; }
    if (!editing && !data.password) { bg.querySelector('#ferr').textContent='Set a password for the new login.'; return; }
    if (editing && !data.password) delete data.password;
    try { await api.saveUser(data, item?.id); toast(editing?'Login updated':'Login created'); close();
      await loadRefs(); renderSection(document.querySelector('#main')); }
    catch(e){ bg.querySelector('#ferr').textContent = e.message; }
  });
  document.body.appendChild(bg);
}

async function renderAssign(mount) {
  if (!REFS.routes || !REFS.routes.length) { try { await loadRefs(); } catch {} }
  const R = { routes: REFS.routes || [], buses: REFS.buses || [], drivers: REFS.drivers || [], incharges: REFS.incharges || [] };
  let items = [], loadErr = '';
  try { items = (await api.assignments()).items || []; }
  catch (e) { loadErr = e.message || 'Could not load existing assignments.'; }
  const opt = (arr, val, get) => arr.map(x=>`<option value="${x.id}" ${x.id==val?'selected':''}>${esc(get(x))}</option>`).join('');
  const st = renderAssign._edit || {};   // when editing, prefill from a row
  const insts = REFS.institutions || [];
  const curInst = INSTMODE ? (store.user.institution_id || '') : (st.route_id ? (R.routes.find(r=>r.id==st.route_id)||{}).institution_id : '');
  const routeOpts = (inst) => `<option value="">Choose route</option>` + opt(R.routes.filter(r=>!inst||String(r.institution_id)===String(inst)), st.route_id, r=>r.route_code+' — '+r.route_name);
  const inchOpts  = (inst) => `<option value="">—</option>` + opt(R.incharges.filter(u=>!inst||String(u.institution_id)===String(inst)), st.incharge_id, u=>u.name);
  mount.innerHTML = head('Assign route', 'Standing assignment — applies every day until you change it') + `<div class="main__body">
    <div class="card" style="margin-bottom:20px">
      <div style="font-family:Oswald;font-weight:600;font-size:16px;margin-bottom:14px">${st.route_id?'Edit assignment':'New / update assignment'}</div>
      <div class="form-grid">
        ${(insts.length && !INSTMODE)?`<label class="flabel full"><span>Institution (filters routes &amp; incharges)</span><select class="fselect" id="a-inst">
          <option value="">All institutions</option>
          ${insts.map(i=>`<option value="${i.id}" ${i.id==curInst?'selected':''}>${esc(i.short_name||i.name)}</option>`).join('')}</select></label>`:''}
        <label class="flabel"><span>Route *</span><select class="fselect" id="a-route">${routeOpts(curInst)}</select></label>
        <label class="flabel"><span>Apply to *</span><select class="fselect" id="a-shift">
          <option value="both" ${st.shift?'':'selected'}>Both sessions (morning + evening)</option>
          <option value="morning" ${st.shift==='morning'?'selected':''}>Morning only</option>
          <option value="evening" ${st.shift==='evening'?'selected':''}>Evening only</option></select></label>
        ${INSTMODE?'':`<label class="flabel"><span>Bus</span><select class="fselect" id="a-bus"><option value="">—</option>${opt(R.buses,st.bus_id,b=>b.registration_number)}</select></label>
        <label class="flabel"><span>Driver</span><select class="fselect" id="a-driver"><option value="">—</option>${opt(R.drivers,st.driver_id,d=>d.name)}</select></label>`}
        <label class="flabel full"><span>Bus incharge</span><select class="fselect" id="a-incharge">${inchOpts(curInst)}</select></label>
      </div>
      <div class="modal__foot" style="border:0;padding:14px 0 0">
        ${st.route_id?'<button class="btn btn--sm btn--line" id="a-cancel">Cancel edit</button>':''}
        <button class="btn btn--sm" id="a-save">Save assignment</button></div>
    </div>
    <div class="section-h">Current assignments</div>
    ${loadErr?`<div class="alert-card is-expired" style="margin-bottom:12px"><div class="alert-card__ic">⚠️</div>
      <div class="alert-card__main"><div class="alert-card__t">${esc(loadErr)}</div>
      <div class="alert-card__s">If this mentions a missing table/column, reload the database: <span class="mono">mysql -u root -p &lt; db/schema.sql</span></div></div></div>`:''}
    <div class="tablewrap"><table class="tbl"><thead><tr><th>Route</th><th>Shift</th><th>Bus</th><th>Driver</th><th>Bus incharge</th><th></th></tr></thead><tbody>
    ${items.length?items.map(a=>`<tr>
      <td><b>${esc(a.route_code)}</b> · ${esc(a.route_name||'')}</td>
      <td>${a.shift==='morning'?'☀️ Morning':'🌙 Evening'}</td>
      <td class="mono">${esc(a.registration_number||'—')}</td>
      <td>${esc(a.driver_name||'—')}</td>
      <td>${esc(a.incharge_name||'—')}</td>
      <td><button class="icon-btn" data-ea='${esc(JSON.stringify({route_id:a.route_id,shift:a.shift,bus_id:a.bus_id,driver_id:a.driver_id,incharge_id:a.incharge_id}))}' aria-label="Edit">✎</button></td>
    </tr>`).join(''):'<tr><td colspan="6" class="muted">No assignments yet. Assign a route above.</td></tr>'}</tbody></table></div>
    <p style="color:var(--text-dim);font-size:12.5px;margin-top:12px">Drivers and incharges see their route automatically every day based on this — no need to re-assign daily.</p>
  </div>`;
  mount.querySelector('#a-inst')?.addEventListener('change', (e) => {
    const inst = e.target.value;
    mount.querySelector('#a-route').innerHTML = routeOpts(inst);
    mount.querySelector('#a-incharge').innerHTML = inchOpts(inst);
  });
  mount.querySelector('#a-save').addEventListener('click', async () => {
    const body = { route_id: mount.querySelector('#a-route').value, shift: mount.querySelector('#a-shift').value,
      bus_id: mount.querySelector('#a-bus')?.value || null, driver_id: mount.querySelector('#a-driver')?.value || null,
      incharge_id: mount.querySelector('#a-incharge').value };
    if (!body.route_id) return toast('Choose a route first.');
    try { await api.assign(body); toast('Assignment saved'); renderAssign._edit = null; renderSection(mount); } catch(e){ toast(e.message); }
  });
  mount.querySelector('#a-cancel')?.addEventListener('click', () => { renderAssign._edit = null; renderSection(mount); });
  mount.querySelectorAll('[data-ea]').forEach(b => b.addEventListener('click', () => {
    renderAssign._edit = JSON.parse(b.dataset.ea); renderSection(mount);
    document.querySelector('#main')?.scrollIntoView({ behavior:'smooth' });
  }));
}

/* ---- Consolidated attendance report (with student names) ---- */
async function renderReports(mount) {
  if (!REFS.institutions || !REFS.institutions.length) { try { await loadRefs(); } catch {} }
  const today = new Date().toISOString().slice(0, 10);
  const st = renderReports._state || (renderReports._state = { type:'attendance', date: today, from: today, to: today, routeId:'', shift:'', institutionId:'' });
  const TYPES = [['attendance','Attendance register'],['absentees','Absentees (date range)'],['fuel','Fuel usage'],['distance','Distance travelled'],['maintenance','Maintenance / spare parts'],['drivertrips','Driver trips (date range)']];
  const instOpts = `<option value="">All institutions</option>` + (REFS.institutions||[]).map(i=>`<option value="${i.id}" ${i.id==st.institutionId?'selected':''}>${esc(i.short_name||i.name)}</option>`).join('');
  const routeOpts = `<option value="">All routes</option>` + REFS.routes.map(r=>`<option value="${r.id}" ${r.id==st.routeId?'selected':''}>${esc(r.route_code)} — ${esc(r.route_name)}</option>`).join('');
  const shiftOpts = ['','morning','evening'].map(v=>`<option value="${v}" ${v===st.shift?'selected':''}>${v?(v[0].toUpperCase()+v.slice(1)):'Both shifts'}</option>`).join('');
  const isAtt = st.type==='attendance';
  const filters = isAtt
    ? `<label class="flabel"><span>Date</span><input class="finput" id="r-date" type="date" value="${st.date}"/></label>
       <label class="flabel"><span>Route</span><select class="fselect" id="r-route">${routeOpts}</select></label>
       <label class="flabel"><span>Shift</span><select class="fselect" id="r-shift">${shiftOpts}</select></label>`
    : `<label class="flabel"><span>From</span><input class="finput" id="r-from" type="date" value="${st.from}"/></label>
       <label class="flabel"><span>To</span><input class="finput" id="r-to" type="date" value="${st.to}"/></label>`;
  mount.innerHTML = head('Reports', 'Attendance, absentees, fuel, distance and maintenance — institution-wise') + `<div class="main__body">
    <div class="card" style="margin-bottom:18px"><div class="form-grid" style="grid-template-columns:repeat(4,1fr) auto auto auto;align-items:end">
      <label class="flabel"><span>Report</span><select class="fselect" id="r-type">${TYPES.map(([v,l])=>`<option value="${v}" ${v===st.type?'selected':''}>${l}</option>`).join('')}</select></label>
      <label class="flabel"><span>Institution</span><select class="fselect" id="r-inst">${instOpts}</select></label>
      ${filters}
      <button class="btn btn--sm" id="r-run">Run</button>
      <button class="btn btn--sm btn--line" id="r-csv">CSV</button>
      <button class="btn btn--sm btn--line" id="r-pdf">PDF</button>
    </div></div>
    <div id="r-out"><div class="empty">Loading…</div></div>
  </div>`;
  const out = mount.querySelector('#r-out');
  mount.querySelector('#r-type').addEventListener('change', (e)=>{ st.type = e.target.value; renderSection(mount); });

  const money = (n)=>'₹'+Math.round(n||0).toLocaleString('en-IN');
  const tbl = (head, rows)=>`<div class="tablewrap"><table class="tbl"><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows||'<tr><td class="muted">No data.</td></tr>'}</tbody></table></div>`;

  async function run() {
    st.institutionId = mount.querySelector('#r-inst').value;
    if (isAtt) { st.date = mount.querySelector('#r-date').value||today; st.routeId = mount.querySelector('#r-route').value; st.shift = mount.querySelector('#r-shift').value; }
    else { st.from = mount.querySelector('#r-from').value||today; st.to = mount.querySelector('#r-to').value||today; }
    out.innerHTML = '<div class="empty">Loading…</div>';
    try {
      if (isAtt) return await runAttendance();
      if (st.type==='absentees') return await runAbsentees();
      if (st.type==='fuel') return await runFuel();
      if (st.type==='distance') return await runDistance();
      if (st.type==='maintenance') return await runMaint();
      if (st.type==='drivertrips') return await runDriverTrips();
    } catch (e) { out.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }

  async function runAttendance() {
    const data = await api.report(st.date, st.routeId, st.shift, st.institutionId); renderReports._last = { type:'attendance', data };
    const s = data.summary;
    out.innerHTML = `<div class="cards" style="margin-bottom:18px">
      <div class="card"><div class="card__l">Students</div><div class="card__n">${s.total}</div></div>
      <div class="card"><div class="card__l">Present</div><div class="card__n card__n--green">${s.present}</div></div>
      <div class="card"><div class="card__l">Absent</div><div class="card__n" style="color:var(--absent)">${s.absent}</div></div>
      <div class="card"><div class="card__l">Attendance</div><div class="card__n card__n--amber">${s.rate}%</div></div></div>
      <div class="section-h">${esc(fmtDate(data.date))}${st.shift?` · ${esc(st.shift)}`:' · both shifts'}${st.institutionId?` · ${esc(instLabel(st.institutionId))}`:''}</div>
      ${tbl(['#','ID','Name','Institution','Class','Route','Stop','Status'], data.rows.map((r,i)=>`<tr><td class="mono muted">${i+1}</td><td class="mono">${esc(r.student_id)}</td><td><b>${esc(r.name)}</b></td><td>${esc(r.institution||'—')}</td><td>${esc(r.class_grade||'—')}</td><td class="mono">${esc(r.route_code||'—')}</td><td>${esc(r.stop_name||'—')}</td><td>${r.status==='present'?'<span class="tag tag--ok">Present</span>':'<span class="tag" style="background:#fdeceb;color:var(--absent)">Absent</span>'}</td></tr>`).join(''))}`;
  }

  async function runAbsentees() {
    const data = await api.repAbsentees(st.from, st.to, st.institutionId); renderReports._last = { type:'absentees', data };
    const totalAbsent = data.students.reduce((s,r)=>s+r.absent_days,0);
    out.innerHTML = `<div class="cards" style="margin-bottom:18px">
      <div class="card"><div class="card__l">Students</div><div class="card__n">${data.students.length}</div></div>
      <div class="card"><div class="card__l">Absent day-count</div><div class="card__n" style="color:var(--absent)">${totalAbsent}</div></div>
      <div class="card"><div class="card__l">Days covered</div><div class="card__n">${data.days.length}</div></div></div>
      <div class="section-h">Day-wise · ${esc(fmtDate(data.from))} → ${esc(fmtDate(data.to))}${st.institutionId?` · ${esc(instLabel(st.institutionId))}`:''}</div>
      ${tbl(['Date','Expected','Present','Absent'], data.days.map(d=>`<tr><td class="mono">${esc(fmtDate(d.date))}</td><td class="mono">${d.expected}</td><td class="mono">${d.present}</td><td class="mono" style="color:var(--absent)"><b>${d.absent}</b></td></tr>`).join(''))}
      <div class="section-h" style="margin-top:22px">By student (most absences first)</div>
      ${tbl(['Name','Institution','Class','Route','School days','Present','Absent'], data.students.map(r=>`<tr><td><b>${esc(r.name)}</b></td><td>${esc(r.institution||'—')}</td><td>${esc(r.class_grade||'—')}</td><td class="mono">${esc(r.route_code||'—')}</td><td class="mono">${r.school_days}</td><td class="mono">${r.present_days}</td><td class="mono" style="color:var(--absent)"><b>${r.absent_days}</b></td></tr>`).join(''))}`;
  }

  async function runFuel() {
    const data = await api.repFuel(st.from, st.to, st.institutionId); renderReports._last = { type:'fuel', data };
    const tL = data.byBus.reduce((s,r)=>s+r.liters,0), tC = data.byBus.reduce((s,r)=>s+r.cost,0);
    out.innerHTML = `<div class="cards" style="margin-bottom:18px">
      <div class="card"><div class="card__l">Total diesel</div><div class="card__n card__n--amber">${tL.toFixed(1)} L</div></div>
      <div class="card"><div class="card__l">Total spend</div><div class="card__n">${money(tC)}</div></div>
      <div class="card"><div class="card__l">Days</div><div class="card__n">${data.days.length}</div></div></div>
      <div class="section-h">Day-wise · ${esc(fmtDate(data.from))} → ${esc(fmtDate(data.to))}</div>
      ${tbl(['Date','Fills','Litres','Cost'], data.days.map(d=>`<tr><td class="mono">${esc(fmtDate(d.date))}</td><td class="mono">${d.fills}</td><td class="mono">${d.liters.toFixed(1)} L</td><td class="mono">${money(d.cost)}</td></tr>`).join(''))}
      <div class="section-h" style="margin-top:22px">By institution</div>
      ${tbl(['Institution','Fills','Litres','Cost'], data.byInstitution.map(g=>`<tr><td><b>${esc(g.institution)}</b></td><td class="mono">${g.fills}</td><td class="mono">${g.liters.toFixed(1)} L</td><td class="mono">${money(g.cost)}</td></tr>`).join(''))}
      <div class="section-h" style="margin-top:22px">By bus</div>
      ${tbl(['Bus','Institution','Fills','Litres','Cost'], data.byBus.map(b=>`<tr><td class="mono"><b>${esc(b.registration_number)}</b></td><td>${esc(b.institution||'—')}</td><td class="mono">${b.fills}</td><td class="mono">${b.liters.toFixed(1)} L</td><td class="mono">${money(b.cost)}</td></tr>`).join(''))}`;
  }

  async function runDistance() {
    const data = await api.repDistance(st.from, st.to, st.institutionId); renderReports._last = { type:'distance', data };
    const tKm = data.byBus.reduce((s,r)=>s+r.km,0);
    out.innerHTML = `<div class="cards" style="margin-bottom:18px">
      <div class="card"><div class="card__l">Total distance</div><div class="card__n card__n--amber">${tKm.toLocaleString('en-IN')} km</div></div>
      <div class="card"><div class="card__l">Buses</div><div class="card__n">${data.byBus.length}</div></div>
      <div class="card"><div class="card__l">Days</div><div class="card__n">${data.days.length}</div></div></div>
      <div class="section-h">Day-wise · ${esc(fmtDate(data.from))} → ${esc(fmtDate(data.to))}</div>
      ${tbl(['Date','Trips','Distance'], data.days.map(d=>`<tr><td class="mono">${esc(fmtDate(d.date))}</td><td class="mono">${d.trips}</td><td class="mono">${d.km.toLocaleString('en-IN')} km</td></tr>`).join(''))}
      <div class="section-h" style="margin-top:22px">By bus</div>
      ${tbl(['Bus','Institution','Trips','Distance'], data.byBus.map(b=>`<tr><td class="mono"><b>${esc(b.registration_number)}</b></td><td>${esc(b.institution||'—')}</td><td class="mono">${b.trips}</td><td class="mono">${b.km.toLocaleString('en-IN')} km</td></tr>`).join(''))}
      <div class="section-h" style="margin-top:22px">By institution</div>
      ${tbl(['Institution','Trips','Distance'], data.byInstitution.map(g=>`<tr><td><b>${esc(g.institution)}</b></td><td class="mono">${g.trips}</td><td class="mono">${g.km.toLocaleString('en-IN')} km</td></tr>`).join(''))}`;
  }

  async function runMaint() {
    const data = await api.repMaint(st.from, st.to, st.institutionId); renderReports._last = { type:'maintenance', data };
    const tC = data.byBus.reduce((s,r)=>s+r.cost,0);
    out.innerHTML = `<div class="cards" style="margin-bottom:18px">
      <div class="card"><div class="card__l">Service jobs</div><div class="card__n">${data.records.length}</div></div>
      <div class="card"><div class="card__l">Total cost</div><div class="card__n card__n--amber">${money(tC)}</div></div></div>
      <div class="section-h">Spare parts / service records · ${esc(fmtDate(data.from))} → ${esc(fmtDate(data.to))}</div>
      ${tbl(['Date','Bus','Institution','Work done','Cost','Odometer','Notes'], data.records.map(r=>`<tr><td class="mono">${esc(fmtDate(r.service_date))}</td><td class="mono">${esc(r.registration_number||'—')}</td><td>${esc(r.institution||'—')}</td><td>${esc(r.service_type||'—')}</td><td class="mono">${money(r.cost)}</td><td class="mono">${r.odometer!=null?Number(r.odometer).toLocaleString('en-IN'):'—'}</td><td>${esc(r.notes||'—')}</td></tr>`).join(''))}
      <div class="section-h" style="margin-top:22px">Amount by bus</div>
      ${tbl(['Bus','Institution','Jobs','Amount'], data.byBus.map(b=>`<tr><td class="mono"><b>${esc(b.registration_number)}</b></td><td>${esc(b.institution||'—')}</td><td class="mono">${b.jobs}</td><td class="mono">${money(b.cost)}</td></tr>`).join(''))}
      <div class="section-h" style="margin-top:22px">Amount by institution</div>
      ${tbl(['Institution','Jobs','Amount'], data.byInstitution.map(g=>`<tr><td><b>${esc(g.institution)}</b></td><td class="mono">${g.jobs}</td><td class="mono">${money(g.cost)}</td></tr>`).join(''))}`;
  }

  async function runDriverTrips() {
    const data = await api.repDriverTrips(st.from, st.to); renderReports._last = { type:'drivertrips', data };
    const totT = data.byDriver.reduce((s2,r)=>s2+r.trips,0), totK = data.byDriver.reduce((s2,r)=>s2+r.km,0);
    out.innerHTML = `<div class="cards" style="margin-bottom:18px">
      <div class="card"><div class="card__l">Total trips</div><div class="card__n">${totT}</div></div>
      <div class="card"><div class="card__l">Total distance</div><div class="card__n card__n--amber">${totK.toLocaleString('en-IN')} km</div></div>
      <div class="card"><div class="card__l">Drivers</div><div class="card__n">${data.byDriver.length}</div></div></div>
      <div class="section-h">Trips per driver · ${esc(fmtDate(data.from))} → ${esc(fmtDate(data.to))}</div>
      ${tbl(['Driver','Trips taken','Completed','Days worked','Distance'], data.byDriver.map(d=>`<tr><td><b>${esc(d.driver_name||'—')}</b></td><td class="mono">${d.trips}</td><td class="mono">${d.completed}</td><td class="mono">${d.days}</td><td class="mono">${d.km.toLocaleString('en-IN')} km</td></tr>`).join(''))}
      <div class="section-h" style="margin-top:22px">Every trip</div>
      ${tbl(['Date','Trip','Driver','Bus','Opening km','Closing km','Distance','To'], data.records.map(r=>`<tr><td class="mono">${esc(fmtDate(r.log_date))}</td><td>${esc((r.shift||'—').replace('trip','Trip '))}</td><td>${esc(r.driver_name||'—')}</td><td class="mono">${esc(r.registration_number||'—')}</td><td class="mono">${esc(r.start_km??'—')}</td><td class="mono">${esc(r.end_km??'—')}</td><td class="mono">${r.km!=null?r.km+' km':'—'}</td><td>${esc(r.end_stop||'—')}</td></tr>`).join(''))}`;
  }

  function csvDownload(name, header, rows) {
    const esc2 = (v)=>`"${String(v==null?'':v).replace(/"/g,'""')}"`;
    const lines = [header.join(',')].concat(rows.map(r=>r.map(esc2).join(',')));
    const blob = new Blob([lines.join('\n')], { type:'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); toast('CSV downloaded');
  }
  function downloadCsv() {
    const L = renderReports._last; if (!L) return toast('Run a report first.');
    const d = L.data;
    if (L.type==='attendance') return csvDownload(`attendance_${d.date}.csv`, ['#','StudentID','Name','Institution','Class','Route','Stop','Status'], d.rows.map((r,i)=>[i+1,r.student_id,r.name,r.institution||'',r.class_grade||'',r.route_code||'',r.stop_name||'',r.status]));
    if (L.type==='absentees') return csvDownload(`absentees_${d.from}_${d.to}.csv`, ['Name','Institution','Class','Route','SchoolDays','Present','Absent'], d.students.map(r=>[r.name,r.institution||'',r.class_grade||'',r.route_code||'',r.school_days,r.present_days,r.absent_days]));
    if (L.type==='fuel') return csvDownload(`fuel_${d.from}_${d.to}.csv`, ['Bus','Institution','Fills','Litres','Cost'], d.byBus.map(b=>[b.registration_number,b.institution||'',b.fills,b.liters.toFixed(1),Math.round(b.cost)]));
    if (L.type==='distance') return csvDownload(`distance_${d.from}_${d.to}.csv`, ['Bus','Institution','Trips','KM'], d.byBus.map(b=>[b.registration_number,b.institution||'',b.trips,b.km]));
    if (L.type==='drivertrips') return csvDownload(`driver_trips_${d.from}_${d.to}.csv`, ['Driver','Trips','Completed','Days','KM'], d.byDriver.map(r=>[r.driver_name||'',r.trips,r.completed,r.days,r.km]));
    if (L.type==='maintenance') return csvDownload(`maintenance_${d.from}_${d.to}.csv`, ['Date','Bus','Institution','Work','Cost','Odometer','Notes'], d.records.map(r=>[r.service_date,r.registration_number||'',r.institution||'',r.service_type||'',Math.round(r.cost),r.odometer||'',r.notes||'']));
  }

  mount.querySelector('#r-run').addEventListener('click', run);
  mount.querySelector('#r-csv').addEventListener('click', downloadCsv);
  mount.querySelector('#r-pdf').addEventListener('click', reportPdf);
  run();
}

/* ---- Diesel usage per vehicle (admin) ---- */
async function renderDiesel(mount) {
  const { rows, byInstitution = [] } = await api.fuelReport();
  const totL = rows.reduce((s,r)=>s+Number(r.liters||0),0);
  const totC = rows.reduce((s,r)=>s+Number(r.cost||0),0);
  mount.innerHTML = head('Diesel usage', 'Fuel logged by drivers and admin — by institution, and per vehicle',
    RO?'':`<button class="btn btn--sm" id="d-add">+ Diesel entry</button> <button class="btn btn--sm btn--line" id="d-pdf">🖨 Save PDF</button>`) + `<div class="main__body">
    <div class="cards" style="margin-bottom:18px">
      <div class="card"><div class="card__l">Vehicles</div><div class="card__n">${rows.length}</div></div>
      <div class="card"><div class="card__l">Total diesel</div><div class="card__n card__n--amber">${totL.toFixed(1)}<span style="font-size:16px"> L</span></div></div>
      <div class="card"><div class="card__l">Total spend</div><div class="card__n">₹${Math.round(totC).toLocaleString('en-IN')}</div></div>
    </div>

    <div class="section-h">Diesel by institution</div>
    <div class="tablewrap" style="margin-bottom:24px"><table class="tbl"><thead><tr>
      <th>Institution</th><th>Buses</th><th>Fills</th><th>Litres</th><th>Cost ₹</th>
    </tr></thead><tbody>
    ${byInstitution.map(g=>`<tr><td><b>${esc(g.institution||'Unassigned')}</b></td>
      <td class="mono">${g.buses}</td><td class="mono">${g.fills}</td>
      <td class="mono">${Number(g.liters).toFixed(1)} L</td>
      <td class="mono">${g.cost?'₹'+Math.round(g.cost).toLocaleString('en-IN'):'—'}</td></tr>`).join('')||'<tr><td colspan="5" class="muted">No diesel logged yet.</td></tr>'}
    </tbody></table></div>

    <div class="section-h">Per vehicle <span style="font-weight:400;font-size:13px;color:var(--text-dim);text-transform:none;letter-spacing:0">— click a bus to see every diesel fill</span></div>
    <div class="tablewrap"><table class="tbl"><thead><tr>
      <th>Bus</th><th>Institution</th><th>Fills</th><th>Litres</th><th>Cost ₹</th><th>Distance</th><th>Mileage</th><th>Last fill</th>
    </tr></thead><tbody>
    ${rows.map(r=>`<tr data-bus="${r.id}" style="cursor:pointer">
      <td class="mono"><b style="color:var(--marigold-dim)">${esc(r.registration_number)}</b></td>
      <td>${esc(r.institution||'—')}</td>
      <td class="mono">${r.fills}</td>
      <td class="mono">${Number(r.liters).toFixed(1)} L</td>
      <td class="mono">${r.cost?'₹'+Math.round(r.cost).toLocaleString('en-IN'):'—'}</td>
      <td class="mono">${r.km?r.km+' km':'—'}</td>
      <td class="mono">${r.mileage!=null?r.mileage+' km/L':'—'}</td>
      <td class="mono muted">${esc(fmtDate(r.last_fill))}</td></tr>`).join('')||'<tr><td colspan="8" class="muted">No diesel logged yet.</td></tr>'}
    </tbody></table></div>
    <p style="color:var(--text-dim);font-size:12.5px;margin-top:12px">Mileage = distance from driver trip logs ÷ litres filled. Click any bus row for its full diesel-fill history.</p>
  </div>`;
  mount.querySelectorAll('[data-bus]').forEach(tr => tr.addEventListener('click', () => openBusFuel(tr.dataset.bus)));
  mount.querySelector('#d-pdf')?.addEventListener('click', () => dieselPdf(rows, byInstitution, totL, totC));
  mount.querySelector('#d-add')?.addEventListener('click', () => openDieselEntry(mount));
}
// Printable receipt for one diesel entry → user saves as PDF
function dieselReceiptPdf(e) {
  const bus = (REFS.buses||[]).find(b=>b.id==e.bus_id)||{};
  const drv = (REFS.drivers||[]).find(d=>d.id==e.driver_id)||{};
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Diesel entry</title><style>
    body{font-family:Arial;margin:34px;color:#13202b} h1{font-size:19px;margin:0 0 2px}
    .head{border-bottom:3px solid #0E2A3B;padding-bottom:8px;margin-bottom:14px}.muted{color:#637480;font-size:11px}
    table{border-collapse:collapse;width:100%;max-width:460px}td{border:1px solid #d8dee3;padding:8px 10px;font-size:13px}
    td:first-child{background:#f1f4f6;font-weight:bold;width:45%}</style></head><body>
    <div class="head"><h1>Nadar TMHNU · Theni — Diesel Entry</h1><div class="muted">Recorded via admin console</div></div>
    <table>
      <tr><td>Bus number</td><td>${bus.registration_number||e.bus_id}</td></tr>
      <tr><td>Driver (filled by)</td><td>${drv.name||'—'}</td></tr>
      <tr><td>Litres filled</td><td>${Number(e.liters).toFixed(2)} L</td></tr>
      <tr><td>Cost</td><td>${e.cost?'₹'+Number(e.cost).toLocaleString('en-IN'):'—'}</td></tr>
      <tr><td>Current odometer</td><td>${e.odometer?Number(e.odometer).toLocaleString('en-IN')+' km':'—'}</td></tr>
      <tr><td>Date</td><td>${e.fuel_date}</td></tr>
    </table>
    <script>window.onload=function(){setTimeout(function(){window.print();},300);};<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to save the PDF.');
  w.document.open(); w.document.write(html); w.document.close();
  toast('Choose "Save as PDF" in the print dialog');
}

function openDieselEntry(mount) {
  if (!demoMode && !navigator.onLine) return toast('You are offline — entry needs a connection.');
  const busOpts = (REFS.buses||[]).map(b=>`<option value="${b.id}">${esc(b.registration_number)}</option>`).join('');
  const bg = el(`<div class="modal-bg"><div class="modal">
    <div class="modal__head"><div class="modal__title">Diesel entry</div><button class="icon-btn" id="x">✕</button></div>
    <div class="modal__body"><div class="form-grid">
      <label class="flabel"><span>Bus *</span><select class="fselect" name="bus_id"><option value="">Choose bus</option>${busOpts}</select></label>
      <label class="flabel"><span>Driver (who filled) *</span><select class="fselect" name="driver_id"><option value="">Choose driver</option>${(REFS.drivers||[]).map(d=>`<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></label>
      <label class="flabel"><span>Litres *</span><input class="finput" name="liters" type="number" step="0.01"/></label>
      <label class="flabel"><span>Cost ₹</span><input class="finput" name="cost" type="number" step="0.01"/></label>
      <label class="flabel"><span>Current odometer (km)</span><input class="finput" name="odometer" type="number"/></label>
      <label class="flabel"><span>Date</span><input class="finput" name="fuel_date" type="date" value="${new Date().toISOString().slice(0,10)}"/></label>
    </div><div class="err" id="ferr" style="text-align:left;margin-top:8px"></div></div>
    <div class="modal__foot"><button class="btn btn--sm btn--line" id="cancel">Cancel</button><button class="btn btn--sm" id="save">Save entry</button></div>
  </div></div>`);
  const close=()=>bg.remove(); bg.addEventListener('click',e=>{if(e.target===bg)close();});
  bg.querySelector('#x').addEventListener('click',close); bg.querySelector('#cancel').addEventListener('click',close);
  bg.querySelector('#save').addEventListener('click', async () => {
    const g = k => bg.querySelector(`[name="${k}"]`).value;
    if (!g('bus_id') || !g('liters')) { bg.querySelector('#ferr').textContent='Choose a bus and enter litres.'; return; }
    try { const entry = { bus_id:g('bus_id'), driver_id:g('driver_id')||null, liters:g('liters'), cost:g('cost')||null, odometer:g('odometer')||null, fuel_date:g('fuel_date') };
      await api.addFuelAdmin(entry);
      toast('Diesel entry saved'); close(); dieselReceiptPdf(entry); renderSection(mount); }
    catch(e){ bg.querySelector('#ferr').textContent = e.message; }
  });
  document.body.appendChild(bg);
}

// Build a clean printable diesel report grouped by institution → user saves as PDF
function dieselPdf(rows, byInstitution, totL, totC) {
  const today = new Date().toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' });
  const groups = {};
  rows.forEach(r => { const k = r.institution || 'Unassigned'; (groups[k] = groups[k] || []).push(r); });
  const money = (n) => '₹' + Math.round(n||0).toLocaleString('en-IN');
  const instSection = (name) => {
    const list = groups[name] || [];
    const gl = list.reduce((s,r)=>s+Number(r.liters||0),0), gc = list.reduce((s,r)=>s+Number(r.cost||0),0);
    const gf = list.reduce((s,r)=>s+Number(r.fills||0),0);
    return `<h2>${name}</h2>
      <p class="sub">${list.length} bus(es) · ${gf} fills · ${gl.toFixed(1)} L · ${money(gc)}</p>
      <table><thead><tr><th>Bus</th><th>Fills</th><th>Litres</th><th>Cost</th><th>Distance</th><th>Mileage</th><th>Last fill</th></tr></thead><tbody>
      ${list.map(r=>`<tr><td>${r.registration_number||''}</td><td>${r.fills}</td><td>${Number(r.liters).toFixed(1)} L</td>
        <td>${r.cost?money(r.cost):'—'}</td><td>${r.km?r.km+' km':'—'}</td><td>${r.mileage!=null?r.mileage+' km/L':'—'}</td>
        <td>${r.last_fill?new Date(r.last_fill).toLocaleDateString('en-IN'):'—'}</td></tr>`).join('')}
      </tbody></table>`;
  };
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Diesel report — ${today}</title>
    <style>
      *{box-sizing:border-box} body{font-family:Arial,Helvetica,sans-serif;color:#13202b;margin:28px;font-size:12px}
      h1{font-size:20px;margin:0 0 2px} h2{font-size:14px;margin:22px 0 2px;border-bottom:2px solid #F4A521;padding-bottom:3px}
      .head{border-bottom:3px solid #0E2A3B;padding-bottom:8px;margin-bottom:8px}
      .muted{color:#637480} .sub{color:#637480;margin:0 0 8px;font-size:11px}
      table{width:100%;border-collapse:collapse;margin-top:4px} th,td{border:1px solid #d8dee3;padding:5px 7px;text-align:left}
      th{background:#f1f4f6;font-size:11px} tfoot td{font-weight:bold}
      .totals{margin:10px 0 0;font-size:13px} .totals b{color:#0E2A3B}
      @media print{body{margin:12mm}}
    </style></head><body>
    <div class="head"><h1>Nadar TMHNU · Theni — Diesel Usage Report</h1>
      <div class="muted">Generated ${today} · Institution-wise</div></div>
    <div class="totals"><b>Overall:</b> ${rows.length} vehicles · ${totL.toFixed(1)} L diesel · ${money(totC)} spend</div>
    <h2>Summary by institution</h2>
    <table><thead><tr><th>Institution</th><th>Buses</th><th>Fills</th><th>Litres</th><th>Cost</th></tr></thead><tbody>
    ${byInstitution.map(g=>`<tr><td>${g.institution||'Unassigned'}</td><td>${g.buses}</td><td>${g.fills}</td><td>${Number(g.liters).toFixed(1)} L</td><td>${money(g.cost)}</td></tr>`).join('')}
    </tbody></table>
    ${Object.keys(groups).sort().map(instSection).join('')}
    <p class="muted" style="margin-top:18px;font-size:10px">Mileage = distance from driver trip logs ÷ litres filled.</p>
    <script>window.onload=function(){setTimeout(function(){window.print();},300);};<\/script>
    </body></html>`;
  const w = window.open('', '_blank');
  if (!w) { toast('Allow pop-ups to save the PDF, then try again.'); return; }
  w.document.open(); w.document.write(html); w.document.close();
  toast('Choose "Save as PDF" in the print dialog');
}

// Drill-down: every diesel fill for one bus (how many times + history)
async function openBusFuel(busId) {
  let d; try { d = await api.busFuel(busId); } catch (e) { return toast(e.message); }
  const bg = el(`<div class="modal-bg"><div class="modal" style="max-width:640px">
    <div class="modal__head"><div class="modal__title">Diesel · ${esc(d.registration_number||'Bus')}</div>
      <button class="icon-btn" id="x">✕</button></div>
    <div class="modal__body">
      <div class="cards" style="margin-bottom:16px">
        <div class="card"><div class="card__l">Times filled</div><div class="card__n">${d.count}</div></div>
        <div class="card"><div class="card__l">Total litres</div><div class="card__n card__n--amber">${Number(d.totalLiters).toFixed(1)}</div></div>
        <div class="card"><div class="card__l">Total cost</div><div class="card__n">₹${Math.round(d.totalCost).toLocaleString('en-IN')}</div></div>
      </div>
      <div class="tablewrap"><table class="tbl"><thead><tr><th>#</th><th>Date</th><th>Litres</th><th>Cost ₹</th><th>Odometer</th><th>Driver</th></tr></thead><tbody>
      ${d.fills.map((f,i)=>`<tr><td class="mono muted">${i+1}</td>
        <td class="mono">${esc(fmtDate(f.fuel_date))}</td>
        <td class="mono">${Number(f.liters).toFixed(1)} L</td>
        <td class="mono">${f.cost?'₹'+Math.round(f.cost).toLocaleString('en-IN'):'—'}</td>
        <td class="mono">${f.odometer!=null?Number(f.odometer).toLocaleString('en-IN')+' km':'—'}</td>
        <td>${esc(f.driver_name||'—')}</td></tr>`).join('')||'<tr><td colspan="6" class="muted">No diesel fills recorded for this bus.</td></tr>'}
      </tbody></table></div>
    </div>
    <div class="modal__foot"><button class="btn btn--sm" id="ok">Close</button></div>
  </div></div>`);
  const close=()=>bg.remove();
  bg.addEventListener('click',e=>{if(e.target===bg)close();});
  bg.querySelector('#x').addEventListener('click',close); bg.querySelector('#ok').addEventListener('click',close);
  document.body.appendChild(bg);
}

/* ---- FC / compliance alerts ---- */
async function renderAlerts(mount) {
  const { alerts, withinDays } = await api.alerts(60);
  mount.innerHTML = head('FC & compliance alerts', `Documents expiring within ${withinDays} days or already expired`) + `<div class="main__body">
    ${alerts.length ? alerts.map(a=>`<div class="alert-card ${a.expired?'is-expired':''}">
      <div class="alert-card__ic">${a.expired?'⛔':'⚠️'}</div>
      <div class="alert-card__main"><div class="alert-card__t">${esc(a.subject)}</div>
        <div class="alert-card__s">${esc(a.type)} · expiry ${esc(fmtDate(a.date))}</div></div>
      <div class="alert-card__when ${a.expired?'exp':'due'}">${a.expired?`Expired ${Math.abs(a.daysLeft)}d ago`:`${a.daysLeft}d left`}</div>
    </div>`).join('') : `<div class="empty"><div class="empty__ic">✅</div><p>All documents are valid. Nothing due soon.</p></div>`}
  </div>`;
}

/* ---- generic modal form helper (for routes/stops) ---- */
function modalForm(label, fields, item, onSave, after) {
  const editing = !!(item && item.id);
  const bg = el(`<div class="modal-bg"><div class="modal">
    <div class="modal__head"><div class="modal__title">${editing?'Edit':'Add'} ${esc(label)}</div>
      <button class="icon-btn" id="x">✕</button></div>
    <div class="modal__body"><div class="form-grid">
      ${fields.map(f=>`<label class="flabel"><span>${esc(f.l)}${f.req?' *':''}</span>
        <input class="finput full" name="${f.k}" type="${f.type==='number'?'number':'text'}" value="${esc(item?.[f.k]??'')}"/></label>`).join('')}
    </div><div class="err" id="ferr" style="text-align:left;margin-top:10px"></div></div>
    <div class="modal__foot"><button class="btn btn--sm btn--line" id="cancel">Cancel</button>
      <button class="btn btn--sm" id="save">${editing?'Save':'Add'}</button></div></div></div>`);
  const close=()=>bg.remove();
  bg.addEventListener('click',e=>{if(e.target===bg)close();});
  bg.querySelector('#x').addEventListener('click',close); bg.querySelector('#cancel').addEventListener('click',close);
  bg.querySelector('#save').addEventListener('click', async () => {
    const data={}; fields.forEach(f=>data[f.k]=bg.querySelector(`[name="${f.k}"]`).value);
    const miss=fields.find(f=>f.req&&!data[f.k]); if(miss){bg.querySelector('#ferr').textContent=`${miss.l} is required.`;return;}
    try{ await onSave(data, item?.id); toast(editing?'Saved':'Added'); close(); after?after():renderSection(document.querySelector('#main')); }
    catch(e){ bg.querySelector('#ferr').textContent=e.message; }
  });
  document.body.appendChild(bg);
}

/* ============================================================
   SHARED + ROUTER
   ============================================================ */
function loading(t){ return el(`<div class="screen"><div class="login"><div class="login__brand"><div class="login__mark">${esc(t)}</div></div></div></div>`); }
function message(title, body, withOut){ const s=el(`<div class="screen"><div class="login"><div class="login__brand">
  <div class="login__mark">Nadar TMS</div><div class="login__title" style="font-size:26px">${esc(title)}</div>
  <div class="login__sub">${esc(body)}</div></div>${withOut?'<button class="btn btn--block" id="out">Sign out</button>':''}</div></div>`);
  if(withOut) s.querySelector('#out').addEventListener('click',signOut); return s; }
function render(node){ app.replaceChildren(node); window.scrollTo(0,0); }
function signOut(){ store.token=null; store.user=null; demoMode=false; adminSection='dashboard'; route(); }

function route(){
  if (!store.token || !store.user) return viewLogin();
  const r = store.user.role;
  if (r === 'admin' || r === 'executive') return viewAdmin();
  if (r === 'institution') return viewAdmin();   // restricted console: students entry + bus-incharge assign
  if (r === 'parent')   return viewParent();
  if (r === 'driver')   return viewDriver();
  return viewIncharge();
}

window.addEventListener('online', () => { if (store.token) flushOutbox(); });

// Delegated file upload: reads the chosen file, uploads it, stores the returned path.
document.addEventListener('change', async (e) => {
  const inp = e.target.closest('input[data-upload]'); if (!inp) return;
  const key = inp.getAttribute('data-upload'); const file = inp.files && inp.files[0];
  const status = document.querySelector(`.upload-status[data-for="${key}"]`);
  const hidden = inp.parentElement.querySelector(`input[name="${key}"]`);
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { if (status) status.textContent = 'File too large (max 5 MB).'; inp.value=''; return; }
  if (status) status.textContent = 'Uploading…';
  try {
    const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    const out = await api.upload(file.name, dataUrl);
    if (hidden) hidden.value = out.path;
    if (status) status.innerHTML = `Uploaded ✓ <a href="${out.path}" target="_blank">view</a>`;
  } catch (err) { if (status) status.textContent = 'Upload failed: ' + (err.message || 'error'); }
});

route();
