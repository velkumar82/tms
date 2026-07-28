/* ============================================================
   Nadar TMS — SINGLE-FILE backend (self-contained).
   No local file requires; all logic is inlined below.
   Run:  node server.js
   ============================================================ */
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
require('dotenv').config();

/* ---- database pool ---- */
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'nadar_tms',
  waitForConnections: true, connectionLimit: 10, queueLimit: 0,
});
async function query(sql, params = []) { const [rows] = await pool.execute(sql, params); return rows; }

/* ---- auth middleware (inlined) ---- */
const SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';

// Verifies the Bearer token and attaches { id, name, role } to req.user
function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Sign in to continue.' });
  }
  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Your session expired. Sign in again.' });
  }
}

// Restricts a route to one or more roles, e.g. requireRole('admin','incharge')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have access to this action.' });
    }
    next();
  };
}

/* ---- controllers (inlined) ---- */
const auth = (() => {
  const module = { exports: {} };
  const exports = module.exports;
// POST /api/auth/login  { email, password }
exports.login = async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Enter your email and password.' });
  }
  try {
    const rows = await query('SELECT * FROM users WHERE email = ? LIMIT 1', [email]);
    const user = rows[0];
    if (!user || !bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }
    const payload = { id: user.id, name: user.name, role: user.role };
    const token = jwt.sign(payload, SECRET, {
      expiresIn: process.env.JWT_EXPIRES_IN || '24h',
    });
    res.json({ token, user: payload });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};

// GET /api/auth/me
exports.me = (req, res) => res.json({ user: req.user });
  return module.exports;
})();
const att = (() => {
  const module = { exports: {} };
  const exports = module.exports;
// GET /api/trips/today
// Returns the trip assigned to the signed-in incharge for today (or the latest running trip).
exports.todayTrip = async (req, res) => {
  try {
    const role = req.user.role;
    const shift = req.query.shift === 'evening' ? 'evening' : 'morning';
    // 1) find the STANDING assignment for this user + shift
    let a, myRoutes = [];
    if (role === 'incharge') {
      myRoutes = await query(`SELECT a.route_id AS id, r.route_code, r.route_name FROM assignments a
        JOIN routes r ON r.id=a.route_id WHERE a.incharge_id=? AND a.shift=? ORDER BY r.route_code`, [req.user.id, shift]);
      const rid = req.query.route_id;
      a = (await query('SELECT * FROM assignments WHERE incharge_id=? AND shift=? ' + (rid ? 'AND route_id=? ' : '') + 'LIMIT 1',
        rid ? [req.user.id, shift, rid] : [req.user.id, shift]))[0];
    } else if (role === 'driver') {
      const dr = await query('SELECT id FROM drivers WHERE user_id=? LIMIT 1', [req.user.id]);
      if (dr.length) a = (await query('SELECT * FROM assignments WHERE driver_id=? AND shift=? LIMIT 1', [dr[0].id, shift]))[0];
    } else { // admin
      const rid = req.query.route_id;
      a = rid
        ? (await query('SELECT * FROM assignments WHERE route_id=? AND shift=? LIMIT 1', [rid, shift]))[0]
        : (await query('SELECT * FROM assignments WHERE shift=? ORDER BY route_id LIMIT 1', [shift]))[0];
    }
    if (!a) return res.status(404).json({ error: `No ${shift} route is assigned to you.` });

    // 2) ensure a trip row exists for today (created from the standing assignment)
    let trips = await query('SELECT id FROM trips WHERE route_id=? AND trip_date=CURDATE() AND shift=? LIMIT 1', [a.route_id, shift]);
    let tripId = trips.length ? trips[0].id : (await query(
      'INSERT INTO trips (route_id, bus_id, driver_id, incharge_id, trip_date, shift, status) VALUES (?,?,?,?,CURDATE(),?,"running")',
      [a.route_id, a.bus_id, a.driver_id, a.incharge_id, shift])).insertId;

    // 3) return the trip with resolved names
    const out = await query(`
      SELECT t.id, t.trip_date, t.shift, t.status,
             r.id AS route_id, r.route_code, r.route_name, r.origin, r.destination,
             b.registration_number, d.name AS driver_name
      FROM trips t JOIN routes r ON r.id=t.route_id
      LEFT JOIN buses b ON b.id=t.bus_id
      LEFT JOIN drivers d ON d.id=t.driver_id
      WHERE t.id=?`, [tripId]);
    res.json({ trip: out[0], routes: myRoutes });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Could not load today\'s trip.' }); }
};

// GET /api/trips/:tripId/roster
// Students on the route, grouped by stop, each with present/absent status for this trip.
exports.roster = async (req, res) => {
  const { tripId } = req.params;
  try {
    const trips = await query(
      `SELECT t.route_id, t.shift, r.origin, r.destination
       FROM trips t JOIN routes r ON r.id = t.route_id WHERE t.id = ?`, [tripId]);
    if (!trips.length) return res.status(404).json({ error: 'Trip not found.' });
    const { route_id: routeId, shift, origin, destination } = trips[0];
    const evening = shift === 'evening';

    // Morning runs origin -> destination (stop sequence ascending).
    // Evening reverses: destination -> origin (sequence descending).
    const stops = await query(
      `SELECT id, stop_name, sequence, scheduled_time FROM stops WHERE route_id = ? ORDER BY sequence ${evening ? 'DESC' : 'ASC'}`,
      [routeId]
    );

    const students = await query(
      `SELECT s.id, s.student_id, s.name, s.class_grade, s.stop_id,
              COALESCE(a.status, 'absent') AS status, a.boarding_time
       FROM students s
       LEFT JOIN attendance a ON a.student_id = s.id AND a.trip_id = ?
       WHERE s.route_id = ?
       ORDER BY s.stop_id, s.name`,
      [tripId, routeId]
    );

    const byStop = stops.map((stop) => ({
      ...stop,
      students: students.filter((st) => st.stop_id === stop.id),
    }));

    const present = students.filter((s) => s.status === 'present').length;
    res.json({
      routeId, shift,
      direction: evening ? { from: destination, to: origin } : { from: origin, to: destination },
      stops: byStop,
      summary: { total: students.length, present, absent: students.length - present },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the student roster.' });
  }
};

// POST /api/attendance/mark  { tripId, studentId, stopId, status }
// Upserts one student's attendance for the trip.
exports.mark = async (req, res) => {
  const { tripId, studentId, stopId, status } = req.body || {};
  if (!tripId || !studentId || !['present', 'absent'].includes(status)) {
    return res.status(400).json({ error: 'Missing or invalid attendance details.' });
  }
  try {
    const boarding = status === 'present' ? new Date() : null;
    await query(
      `INSERT INTO attendance (trip_id, student_id, stop_id, status, boarding_time, marked_by, attendance_date)
       VALUES (?, ?, ?, ?, ?, ?, CURDATE())
       ON DUPLICATE KEY UPDATE
         status = VALUES(status),
         stop_id = VALUES(stop_id),
         boarding_time = VALUES(boarding_time),
         marked_by = VALUES(marked_by)`,
      [tripId, studentId, stopId || null, status, boarding, req.user.id]
    );
    res.json({ ok: true, studentId, status });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save attendance.' });
  }
};

// POST /api/attendance/submit  { tripId }
// Marks the trip completed once the incharge finishes the round.
exports.submit = async (req, res) => {
  const { tripId } = req.body || {};
  try {
    await query('UPDATE trips SET status = "completed" WHERE id = ?', [tripId]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not submit the trip.' });
  }
};

// GET /api/reports/attendance?date=YYYY-MM-DD&routeId=1   (admin)
// Consolidated report: EVERY student with their status for the day (absentees included by name).
exports.report = async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const routeId = req.query.routeId || null;
  const shift = req.query.shift || null;          // null = all shifts
  const institutionId = req.query.institutionId || null;
  try {
    const rows = await query(
      `SELECT s.student_id, s.name, s.class_grade, s.guardian_phone,
              r.route_code, r.route_name, st.stop_name, st.sequence,
              i.short_name AS institution,
              COALESCE(MAX(CASE WHEN (? IS NULL OR t.shift = ?) THEN a.status END), 'absent') AS status,
              MAX(CASE WHEN (? IS NULL OR t.shift = ?) THEN a.boarding_time END) AS boarding_time
       FROM students s
       LEFT JOIN routes r  ON r.id = s.route_id
       LEFT JOIN stops st  ON st.id = s.stop_id
       LEFT JOIN institutions i ON i.id = s.institution_id
       LEFT JOIN attendance a ON a.student_id = s.id AND a.attendance_date = ?
       LEFT JOIN trips t ON t.id = a.trip_id
       WHERE (? IS NULL OR s.route_id = ?) AND (? IS NULL OR s.institution_id = ?)
       GROUP BY s.id, s.student_id, s.name, s.class_grade, s.guardian_phone,
                r.route_code, r.route_name, st.stop_name, st.sequence, i.short_name
       ORDER BY r.route_code, st.sequence, s.name`,
      [shift, shift, shift, shift, date, routeId, routeId, institutionId, institutionId]
    );
    const present = rows.filter((r) => r.status === 'present').length;
    res.json({
      date, routeId, shift, institutionId,
      summary: { total: rows.length, present, absent: rows.length - present,
                 rate: rows.length ? Math.round((present / rows.length) * 100) : 0 },
      rows,
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not build the report.' }); }
};

// GET /api/attendance/daily/:date?routeId=1   (admin view)
exports.daily = async (req, res) => {
  const { date } = req.params;
  const { routeId } = req.query;
  try {
    const params = [date];
    let sql = `
      SELECT a.attendance_date, r.route_code, s.student_id, s.name,
             a.status, a.boarding_time, st.stop_name
      FROM attendance a
      JOIN students s ON s.id = a.student_id
      JOIN trips t    ON t.id = a.trip_id
      JOIN routes r   ON r.id = t.route_id
      LEFT JOIN stops st ON st.id = a.stop_id
      WHERE a.attendance_date = ?`;
    if (routeId) { sql += ' AND r.id = ?'; params.push(routeId); }
    sql += ' ORDER BY r.route_code, s.name';
    const rows = await query(sql, params);
    res.json({ date, records: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the daily report.' });
  }
};
  return module.exports;
})();
const dash = (() => {
  const module = { exports: {} };
  const exports = module.exports;
// GET /api/dashboard  (admin)
exports.summary = async (req, res) => {
  try {
    const [[buses]] = [await query("SELECT COUNT(*) AS n FROM buses WHERE status='active'")];
    const [[students]] = [await query('SELECT COUNT(*) AS n FROM students')];
    const [[routes]] = [await query('SELECT COUNT(*) AS n FROM routes')];
    const [[presentToday]] = [await query(
      "SELECT COUNT(*) AS n FROM attendance WHERE attendance_date = CURDATE() AND status='present'"
    )];
    const trips = await query(
      `SELECT t.id, r.route_code, r.route_name, b.registration_number,
              d.name AS driver_name, u.name AS incharge_name, t.status
       FROM trips t
       JOIN routes r ON r.id = t.route_id
       LEFT JOIN buses b ON b.id = t.bus_id
       LEFT JOIN drivers d ON d.id = t.driver_id
       LEFT JOIN users u ON u.id = t.incharge_id
       WHERE t.trip_date = CURDATE()
       ORDER BY t.id`
    );
    res.json({
      stats: {
        activeBuses: buses.n,
        students: students.n,
        routes: routes.n,
        presentToday: presentToday.n,
      },
      trips,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the dashboard.' });
  }
};

// GET /api/routes  — routes with their stops
exports.routes = async (req, res) => {
  try {
    const routes = await query('SELECT * FROM routes ORDER BY route_code');
    const stops = await query('SELECT * FROM stops ORDER BY route_id, sequence');
    const withStops = routes.map((r) => ({
      ...r,
      stops: stops.filter((s) => s.route_id === r.id),
    }));
    res.json({ routes: withStops });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load routes.' });
  }
};
  return module.exports;
})();
const crud = (() => {
  const module = { exports: {} };
  const exports = module.exports;
// Whitelist of writable columns per table — prevents arbitrary column writes.
const TABLES = {
  institutions: {
    cols: ['code', 'name', 'short_name'],
    order: 'name',
  },
  buses: {
    cols: ['registration_number', 'bus_model', 'capacity', 'status', 'route_id', 'fc_number', 'fc_expiry', 'insurance_expiry', 'permit_expiry', 'puc_expiry', 'institution_id', 'bus_code', 'bus_name', 'vehicle_type', 'manufacturer', 'manufacturing_year', 'purchase_date', 'fuel_type', 'chassis_no', 'engine_no', 'bus_photo', 'rc_book_file', 'insurance_no', 'insurance_company', 'permit_no', 'permit_type', 'pollution_certificate_no', 'gps_device_id', 'gps_enabled', 'current_odometer_km', 'ownership_type'],
    order: 'registration_number',
  },
  drivers: {
    cols: ['name', 'license_number', 'license_expiry', 'phone', 'route_id', 'user_id', 'status', 'institution_id', 'employee_code', 'father_name', 'date_of_birth', 'gender', 'blood_group', 'alternate_mobile', 'email', 'current_address', 'permanent_address', 'native_place', 'district', 'state', 'pincode', 'aadhaar_no', 'photo', 'joining_date', 'employment_type', 'designation', 'experience_years', 'previous_employer', 'epf_applicable', 'epf_uan_no', 'esi_applicable', 'esi_no', 'license_type', 'license_issue_date', 'badge_no', 'badge_expiry_date', 'emergency_contact_name', 'emergency_contact_relation', 'emergency_contact_no', 'daily_trips'],
    order: 'name',
  },
  students: {
    cols: ['student_id', 'name', 'class_grade', 'rfid_card', 'guardian_phone', 'parent_user_id', 'route_id', 'stop_id', 'institution_id', 'admission_no', 'register_no', 'date_of_birth', 'gender', 'department', 'course', 'year_of_study', 'section', 'student_mobile', 'email', 'parent_name', 'parent_mobile', 'alternate_mobile', 'address', 'photo', 'blood_group', 'status'],
    order: 'name',
  },
  routes: {
    cols: ['route_code', 'route_name', 'origin', 'destination', 'total_distance', 'institution_id'],
    order: 'route_code',
  },
  stops: {
    cols: ['route_id', 'stop_name', 'sequence', 'scheduled_time', 'latitude', 'longitude'],
    order: 'route_id, sequence',
  },
  maintenance_logs: {
    cols: ['bus_id', 'service_date', 'service_type', 'cost', 'odometer', 'next_due_date', 'notes'],
    order: 'service_date DESC',
  },
  tyres: {
    cols: ['bus_id', 'tyre_position', 'tyre_brand', 'tyre_size', 'year_of_make', 'tyre_quality', 'serial_no', 'purchase_date', 'purchase_price', 'fitted_date', 'fitted_odometer_km', 'current_km_run', 'expected_life_km', 'condition_status', 'tyre_status', 'remarks'],
    order: 'bus_id',
  },
};

// Turn '' into NULL so optional foreign keys / dates don't break.
const clean = (v) => (v === '' || v === undefined ? null : v);

function pick(table, body) {
  const def = TABLES[table];
  const data = {};
  def.cols.forEach((c) => { if (c in body) data[c] = clean(body[c]); });
  return data;
}

// GET /api/:table  (optionally ?route_id=1)
exports.list = (table) => async (req, res) => {
  const def = TABLES[table];
  if (!def) return res.status(404).json({ error: 'Unknown record type.' });
  try {
    const params = []; const where = [];
    let sql = `SELECT * FROM \`${table}\``;
    if (req.query.route_id && def.cols.includes('route_id')) { where.push('route_id = ?'); params.push(req.query.route_id); }
    if (req.query.institution_id && def.cols.includes('institution_id')) { where.push('institution_id = ?'); params.push(req.query.institution_id); }
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    sql += ` ORDER BY ${def.order}`;
    res.json({ items: await query(sql, params) });
  } catch (e) { console.error(e); res.status(500).json({ error: `Could not load ${table}.` }); }
};

// Resolve the signed-in institution incharge's own institution_id.
async function myInstId(req) {
  const me = (await query('SELECT institution_id FROM users WHERE id=?', [req.user.id]))[0] || {};
  return me.institution_id || null;
}

// POST /api/:table
exports.create = (table) => async (req, res) => {
  const def = TABLES[table];
  if (!def) return res.status(404).json({ error: 'Unknown record type.' });
  const data = pick(table, req.body || {});
  try {
    if (req.user.role === 'institution') {
      const inst = await myInstId(req);
      if (table === 'routes') data.institution_id = inst;                 // route always created under their own institution
      else if (table === 'stops') {
        const r = data.route_id ? (await query('SELECT institution_id FROM routes WHERE id=?', [data.route_id]))[0] : null;
        if (!r || String(r.institution_id) !== String(inst)) return res.status(403).json({ error: 'You can only add stops to your own institution\'s routes.' });
      } else if ('institution_id' in data) data.institution_id = inst;     // e.g. students
    }
  } catch (e) { console.error(e); return res.status(500).json({ error: 'Could not verify institution.' }); }
  const keys = Object.keys(data);
  if (!keys.length) return res.status(400).json({ error: 'Nothing to save.' });
  try {
    const sql = `INSERT INTO \`${table}\` (${keys.map((k) => `\`${k}\``).join(',')})
                 VALUES (${keys.map(() => '?').join(',')})`;
    const r = await query(sql, keys.map((k) => data[k]));
    res.status(201).json({ id: r.insertId, ...data });
  } catch (e) {
    console.error(e);
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That record already exists.' });
    res.status(500).json({ error: `Could not save the ${table.slice(0, -1)}.` });
  }
};

// PUT /api/:table/:id
exports.update = (table) => async (req, res) => {
  const def = TABLES[table];
  if (!def) return res.status(404).json({ error: 'Unknown record type.' });
  const data = pick(table, req.body || {});
  try {
    if (req.user.role === 'institution') {
      const inst = await myInstId(req);
      if (table === 'routes') {
        const cur = (await query('SELECT institution_id FROM routes WHERE id=?', [req.params.id]))[0];
        if (!cur || String(cur.institution_id) !== String(inst)) return res.status(403).json({ error: 'You can only edit your own institution\'s routes.' });
        data.institution_id = inst;
      } else if (table === 'stops') {
        const cur = (await query('SELECT r.institution_id FROM stops s JOIN routes r ON r.id=s.route_id WHERE s.id=?', [req.params.id]))[0];
        if (!cur || String(cur.institution_id) !== String(inst)) return res.status(403).json({ error: 'You can only edit stops on your own institution\'s routes.' });
      } else if ('institution_id' in data) data.institution_id = inst;
    }
  } catch (e) { console.error(e); return res.status(500).json({ error: 'Could not verify institution.' }); }
  const keys = Object.keys(data);
  if (!keys.length) return res.status(400).json({ error: 'Nothing to update.' });
  try {
    const sql = `UPDATE \`${table}\` SET ${keys.map((k) => `\`${k}\`=?`).join(',')} WHERE id=?`;
    await query(sql, [...keys.map((k) => data[k]), req.params.id]);
    res.json({ id: Number(req.params.id), ...data });
  } catch (e) {
    console.error(e);
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That value is already in use.' });
    res.status(500).json({ error: `Could not update the ${table.slice(0, -1)}.` });
  }
};

// DELETE /api/:table/:id
exports.remove = (table) => async (req, res) => {
  if (!TABLES[table]) return res.status(404).json({ error: 'Unknown record type.' });
  try {
    if (req.user.role === 'institution') {
      const inst = await myInstId(req);
      if (table === 'routes') {
        const cur = (await query('SELECT institution_id FROM routes WHERE id=?', [req.params.id]))[0];
        if (!cur || String(cur.institution_id) !== String(inst)) return res.status(403).json({ error: 'You can only delete your own institution\'s routes.' });
      } else if (table === 'stops') {
        const cur = (await query('SELECT r.institution_id FROM stops s JOIN routes r ON r.id=s.route_id WHERE s.id=?', [req.params.id]))[0];
        if (!cur || String(cur.institution_id) !== String(inst)) return res.status(403).json({ error: 'You can only delete stops on your own institution\'s routes.' });
      } else if (table === 'students') {
        const cur = (await query('SELECT institution_id FROM students WHERE id=?', [req.params.id]))[0];
        if (!cur || String(cur.institution_id) !== String(inst)) return res.status(403).json({ error: 'You can only delete your own institution\'s students.' });
      }
    }
    await query(`DELETE FROM \`${table}\` WHERE id=?`, [req.params.id]);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: `Could not delete the ${table.slice(0, -1)}.` }); }
};
  return module.exports;
})();
const fleet = (() => {
  const module = { exports: {} };
  const exports = module.exports;
// GET /api/fleet/alerts?days=30
// Buses (FC, insurance, permit, PUC) and driver licences expiring within N days or already expired.
exports.alerts = async (req, res) => {
  const days = Number(req.query.days) || 30;
  try {
    const buses = await query('SELECT id, registration_number, fc_number, fc_expiry, insurance_expiry, permit_expiry, puc_expiry FROM buses');
    const drivers = await query('SELECT id, name, license_number, license_expiry FROM drivers');
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const daysLeft = (d) => d ? Math.ceil((new Date(d) - today) / 86400000) : null;

    const alerts = [];
    const flag = (subject, type, date) => {
      const left = daysLeft(date);
      if (left === null) return;
      if (left <= days) alerts.push({ subject, type, date, daysLeft: left, expired: left < 0 });
    };
    buses.forEach((b) => {
      flag(b.registration_number, 'Fitness Certificate (FC)', b.fc_expiry);
      flag(b.registration_number, 'Insurance', b.insurance_expiry);
      flag(b.registration_number, 'Permit', b.permit_expiry);
      flag(b.registration_number, 'Pollution (PUC)', b.puc_expiry);
    });
    drivers.forEach((d) => flag(d.name + ' (licence)', 'Driving Licence', d.license_expiry));

    // Upcoming / overdue vehicle service
    const services = await query(`SELECT m.next_due_date, b.registration_number
      FROM maintenance_logs m LEFT JOIN buses b ON b.id = m.bus_id
      WHERE m.next_due_date IS NOT NULL`);
    services.forEach((m) => flag(m.registration_number || 'Bus', 'Service due', m.next_due_date));

    alerts.sort((a, b) => a.daysLeft - b.daysLeft);
    res.json({ withinDays: days, count: alerts.length, alerts });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load compliance alerts.' }); }
};

// POST /api/assignments  { route_id, shift('morning'|'evening'|'both'), bus_id, driver_id, incharge_id }
// Standing assignment — applies every day until changed.
exports.assign = async (req, res) => {
  const { route_id, bus_id, driver_id, incharge_id } = req.body || {};
  const shift = req.body && req.body.shift;
  if (!route_id) return res.status(400).json({ error: 'Choose a route.' });
  const shifts = (!shift || shift === 'both') ? ['morning', 'evening'] : [shift];
  const inchargeOnly = req.user.role === 'institution';   // institution incharge may set ONLY the bus incharge
  try {
    for (const sh of shifts) {
      if (inchargeOnly) {
        await query(
          `INSERT INTO assignments (route_id, shift, incharge_id) VALUES (?,?,?)
           ON DUPLICATE KEY UPDATE incharge_id=VALUES(incharge_id)`,
          [route_id, sh, incharge_id || null]);
      } else {
        await query(
          `INSERT INTO assignments (route_id, shift, bus_id, driver_id, incharge_id) VALUES (?,?,?,?,?)
           ON DUPLICATE KEY UPDATE bus_id=VALUES(bus_id), driver_id=VALUES(driver_id), incharge_id=VALUES(incharge_id)`,
          [route_id, sh, bus_id || null, driver_id || null, incharge_id || null]);
      }
    }
    // Notify institution incharge, bus incharge and parents about the assignment
    try {
      const r = (await query('SELECT route_code, route_name, institution_id FROM routes WHERE id=?', [route_id]))[0] || {};
      const b = bus_id ? (await query('SELECT registration_number FROM buses WHERE id=?', [bus_id]))[0] : null;
      const d = driver_id ? (await query('SELECT name FROM drivers WHERE id=?', [driver_id]))[0] : null;
      const u = incharge_id ? (await query('SELECT name FROM users WHERE id=?', [incharge_id]))[0] : null;
      const msg = `Route ${r.route_code || route_id} (${shifts.join(' & ')}) assigned — Bus ${b ? b.registration_number : '—'}, Driver ${d ? d.name : '—'}, Incharge ${u ? u.name : '—'}`;
      await query('INSERT INTO notifications (message, route_id, institution_id, incharge_id) VALUES (?,?,?,?)',
        [msg.slice(0, 255), route_id, r.institution_id || null, incharge_id || null]);
    } catch (e) { console.error('notify failed', e); }
    res.json({ ok: true, shifts });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save the assignment.' }); }
};

// GET /api/assignments — standing assignments (per route per shift) with names.
exports.assignments = async (req, res) => {
  try {
    const rows = await query(`
      SELECT a.id, a.route_id, a.shift, a.bus_id, a.driver_id, a.incharge_id,
             r.route_code, r.route_name, b.registration_number,
             d.name AS driver_name, u.name AS incharge_name
      FROM assignments a
      JOIN routes r ON r.id = a.route_id
      LEFT JOIN buses b   ON b.id = a.bus_id
      LEFT JOIN drivers d ON d.id = a.driver_id
      LEFT JOIN users u   ON u.id = a.incharge_id
      ORDER BY r.route_code, a.shift`);
    res.json({ items: rows });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load assignments.' }); }
};

// POST /api/trips/:tripId/location  { latitude, longitude, stopId }
// The incharge/driver app pushes the live bus position.
exports.pushLocation = async (req, res) => {
  const { latitude, longitude, stopId } = req.body || {};
  if (latitude == null || longitude == null) return res.status(400).json({ error: 'Location is required.' });
  try {
    await query('INSERT INTO bus_locations (trip_id, latitude, longitude, stop_id) VALUES (?,?,?,?)',
      [req.params.tripId, latitude, longitude, stopId || null]);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save location.' }); }
};

// GET /api/parent/me — a parent sees their child, today's trip, last bus position, attendance.
exports.parentView = async (req, res) => {
  try {
    const kids = await query(`
      SELECT s.id, s.student_id, s.name, s.class_grade, s.route_id, s.stop_id,
             r.route_code, r.route_name, st.stop_name
      FROM students s
      LEFT JOIN routes r ON r.id = s.route_id
      LEFT JOIN stops st ON st.id = s.stop_id
      WHERE s.parent_user_id = ?`, [req.user.id]);
    if (!kids.length) return res.status(404).json({ error: 'No student is linked to your account.' });

    const child = kids[0];
    const trips = await query(
      'SELECT id, status FROM trips WHERE route_id=? AND trip_date=CURDATE() ORDER BY id DESC LIMIT 1',
      [child.route_id]);
    let location = null, attendance = null, stops = [];
    if (trips.length) {
      const tripId = trips[0].id;
      const loc = await query(
        `SELECT bl.latitude, bl.longitude, bl.recorded_at, s.stop_name
         FROM bus_locations bl LEFT JOIN stops s ON s.id = bl.stop_id
         WHERE bl.trip_id=? ORDER BY bl.recorded_at DESC LIMIT 1`, [tripId]);
      location = loc[0] || null;
      const att = await query('SELECT status, boarding_time FROM attendance WHERE trip_id=? AND student_id=?',
        [tripId, child.id]);
      attendance = att[0] || { status: 'absent' };
      stops = await query('SELECT id, stop_name, sequence, scheduled_time FROM stops WHERE route_id=? ORDER BY sequence',
        [child.route_id]);
    }
    res.json({ child: { ...child, trip: trips[0] || null }, location, attendance, stops });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load tracking info.' }); }
};

// Helper lists for dropdowns in the admin UI
exports.refs = async (req, res) => {
  try {
    const [routes, buses, drivers, incharges, institutions] = await Promise.all([
      query('SELECT id, route_code, route_name, institution_id FROM routes ORDER BY route_code'),
      query('SELECT id, registration_number FROM buses ORDER BY registration_number'),
      query('SELECT id, name FROM drivers ORDER BY name'),
      query("SELECT id, name, institution_id FROM users WHERE role='incharge' ORDER BY name"),
      query('SELECT id, code, name, short_name FROM institutions ORDER BY name'),
    ]);
    res.json({ routes, buses, drivers, incharges, institutions });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load reference data.' }); }
};
  return module.exports;
})();
const driver = (() => {
  const module = { exports: {} };
  const exports = module.exports;
// GET /api/driver/me — this driver's standing assignment + open trip + recent logs (one call)
exports.me = async (req, res) => {
  try {
    const dr = await query('SELECT * FROM drivers WHERE user_id=? LIMIT 1', [req.user.id]);
    const driver = dr[0] || null;
    let assignments = [];
    if (driver) {
      assignments = await query(`SELECT a.shift, r.route_code, r.route_name, r.origin, r.destination, b.id AS bus_id, b.registration_number
        FROM assignments a JOIN routes r ON r.id=a.route_id
        LEFT JOIN buses b ON b.id=a.bus_id
        WHERE a.driver_id=? ORDER BY a.shift`, [driver.id]);
    }
    const open = await query(`SELECT tl.*, b.registration_number FROM trip_logs tl
      LEFT JOIN buses b ON b.id=tl.bus_id WHERE tl.driver_id=? AND tl.end_time IS NULL ORDER BY tl.id DESC LIMIT 1`, [req.user.id]);
    const todayRows = await query(`SELECT tl.*, b.registration_number FROM trip_logs tl
      LEFT JOIN buses b ON b.id=tl.bus_id WHERE tl.driver_id=? AND tl.log_date=CURDATE()`, [req.user.id]);
    const today = {}; todayRows.forEach(t => { today[t.shift] = t; });
    const trips = await query(`SELECT tl.*, b.registration_number FROM trip_logs tl
      LEFT JOIN buses b ON b.id=tl.bus_id WHERE tl.driver_id=? ORDER BY tl.id DESC LIMIT 20`, [req.user.id]);
    const fuel = await query(`SELECT fl.*, b.registration_number FROM fuel_logs fl
      LEFT JOIN buses b ON b.id=fl.bus_id WHERE fl.driver_id=? ORDER BY fl.id DESC LIMIT 20`, [req.user.id]);
    res.json({ driver, assignments, open: open[0] || null, today, logs: { trips, fuel } });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your driver info.' }); }
};

// GET /api/driver/buses — buses to choose from (with route)
exports.buses = async (req, res) => {
  try {
    const rows = await query(`SELECT b.id, b.registration_number, r.route_code
      FROM buses b LEFT JOIN routes r ON r.id = b.route_id ORDER BY b.registration_number`);
    res.json({ items: rows });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load buses.' }); }
};

// GET /api/driver/open — this driver's in-progress trip (started, not ended)
exports.open = async (req, res) => {
  try {
    const rows = await query(`SELECT tl.*, b.registration_number
      FROM trip_logs tl LEFT JOIN buses b ON b.id = tl.bus_id
      WHERE tl.driver_id = ? AND tl.end_time IS NULL ORDER BY tl.id DESC LIMIT 1`, [req.user.id]);
    res.json({ open: rows[0] || null });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your trip.' }); }
};

// POST /api/driver/trip/start  { bus_id, start_km }
exports.startTrip = async (req, res) => {
  const { bus_id, start_km } = req.body || {};
  const shift = ['trip1','trip2','trip3','trip4','trip5'].includes((req.body||{}).shift) ? req.body.shift : 'trip1';
  if (!bus_id || start_km == null || start_km === '') return res.status(400).json({ error: 'Choose a bus and enter the opening kilometer.' });
  try {
    const existing = await query(
      'SELECT id, end_time FROM trip_logs WHERE driver_id=? AND log_date=CURDATE() AND shift=? LIMIT 1',
      [req.user.id, shift]);
    if (existing.length) {
      return res.status(409).json({ error: existing[0].end_time
        ? `Today's ${shift.replace('trip','trip ')} is already completed — it cannot be entered again.`
        : `Today's ${shift.replace('trip','trip ')} is already started — enter the closing km to finish it.` });
    }
    const r = await query(
      'INSERT INTO trip_logs (bus_id, driver_id, log_date, shift, start_time, start_km) VALUES (?,?,CURDATE(),?,NOW(),?)',
      [bus_id, req.user.id, shift, start_km]);
    res.status(201).json({ id: r.insertId });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not start the trip.' }); }
};

// POST /api/driver/trip/end  { id, end_km, end_stop }
exports.endTrip = async (req, res) => {
  const { id, end_km, end_stop } = req.body || {};
  if (!id || end_km == null || end_km === '') return res.status(400).json({ error: 'Enter the ending kilometer.' });
  try {
    await query('UPDATE trip_logs SET end_time = NOW(), end_km = ?, end_stop = ? WHERE id = ? AND driver_id = ?',
      [end_km, end_stop || null, id, req.user.id]);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not end the trip.' }); }
};

// POST /api/driver/fuel  { bus_id, liters, cost, odometer, fuel_date }
exports.addFuel = async (req, res) => {
  const { bus_id, liters, cost, odometer, fuel_date, driver_id } = req.body || {};
  if (!bus_id || liters == null || liters === '') return res.status(400).json({ error: 'Choose a bus and enter the litres of diesel.' });
  try {
    // If admin picked a driver (drivers.id), record that driver's login; otherwise the signed-in user.
    let uid = req.user.id;
    if (driver_id) {
      const d = (await query('SELECT user_id FROM drivers WHERE id=?', [driver_id]))[0];
      uid = d && d.user_id ? d.user_id : null;
    }
    const r = await query(
      'INSERT INTO fuel_logs (bus_id, driver_id, liters, cost, odometer, fuel_date) VALUES (?,?,?,?,?,?)',
      [bus_id, uid, liters, cost || null, odometer || null, fuel_date || new Date().toISOString().slice(0, 10)]);
    res.status(201).json({ id: r.insertId });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save the diesel entry.' }); }
};

// GET /api/driver/logs — recent trips + fuel entries for this driver
exports.logs = async (req, res) => {
  try {
    const trips = await query(`SELECT tl.*, b.registration_number FROM trip_logs tl
      JOIN buses b ON b.id = tl.bus_id WHERE tl.driver_id = ? ORDER BY tl.id DESC LIMIT 20`, [req.user.id]);
    const fuel = await query(`SELECT fl.*, b.registration_number FROM fuel_logs fl
      JOIN buses b ON b.id = fl.bus_id WHERE fl.driver_id = ? ORDER BY fl.id DESC LIMIT 20`, [req.user.id]);
    res.json({ trips, fuel });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your logs.' }); }
};

// GET /api/reports/fuel  (admin) — diesel usage per vehicle + per institution
exports.fuelReport = async (req, res) => {
  try {
    const fuel = await query(`SELECT b.id, b.registration_number, b.institution_id,
        i.short_name AS institution, i.name AS institution_name,
        COUNT(fl.id) AS fills, COALESCE(SUM(fl.liters),0) AS liters,
        COALESCE(SUM(fl.cost),0) AS cost, MAX(fl.fuel_date) AS last_fill
      FROM buses b
      LEFT JOIN fuel_logs fl ON fl.bus_id = b.id
      LEFT JOIN institutions i ON i.id = b.institution_id
      GROUP BY b.id, b.registration_number, b.institution_id, i.short_name, i.name
      ORDER BY liters DESC`);
    const km = await query(`SELECT bus_id, COALESCE(SUM(end_km - start_km),0) AS km
      FROM trip_logs WHERE end_km IS NOT NULL AND start_km IS NOT NULL GROUP BY bus_id`);
    const kmBy = Object.fromEntries(km.map((r) => [r.bus_id, Number(r.km)]));
    const rows = fuel.map((r) => {
      const litres = Number(r.liters), distance = kmBy[r.id] || 0;
      return { ...r, liters: litres, cost: Number(r.cost), fills: Number(r.fills), km: distance,
        mileage: litres > 0 ? Math.round((distance / litres) * 10) / 10 : null };
    });
    // institution-wise totals
    const instMap = {};
    rows.forEach((r) => {
      const key = r.institution_id || 0;
      if (!instMap[key]) instMap[key] = { institution_id: r.institution_id, institution: r.institution || 'Unassigned',
        institution_name: r.institution_name || 'Unassigned', buses: 0, fills: 0, liters: 0, cost: 0 };
      instMap[key].buses += 1; instMap[key].fills += r.fills;
      instMap[key].liters += r.liters; instMap[key].cost += r.cost;
    });
    const byInstitution = Object.values(instMap).sort((a, b) => b.liters - a.liters);
    res.json({ rows, byInstitution });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load diesel usage.' }); }
};

// GET /api/fuel/bus/:busId  (admin) — every diesel fill for one bus
exports.busFuel = async (req, res) => {
  try {
    const bus = (await query('SELECT registration_number FROM buses WHERE id=?', [req.params.busId]))[0];
    const fills = await query(
      `SELECT fl.id, fl.fuel_date, fl.liters, fl.cost, fl.odometer, u.name AS driver_name
       FROM fuel_logs fl LEFT JOIN users u ON u.id = fl.driver_id
       WHERE fl.bus_id = ? ORDER BY fl.fuel_date DESC, fl.id DESC`, [req.params.busId]);
    const totalL = fills.reduce((s, f) => s + Number(f.liters || 0), 0);
    const totalC = fills.reduce((s, f) => s + Number(f.cost || 0), 0);
    res.json({
      registration_number: bus ? bus.registration_number : '',
      count: fills.length,
      totalLiters: Math.round(totalL * 100) / 100,
      totalCost: Math.round(totalC * 100) / 100,
      fills: fills.map((f) => ({ ...f, liters: Number(f.liters), cost: Number(f.cost || 0) })),
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load diesel fills for this bus.' }); }
};
  return module.exports;
})();

/* ---- API routes (inlined) ---- */
/* ---- user accounts / logins (admin) ---- */
const users = (() => {
  const exports = {};
  // GET /api/users?role=driver   — never returns password hashes
  exports.list = async (req, res) => {
    try {
      const params = []; const where = [];
      let sql = 'SELECT id, name, email, phone, role, institution_id FROM users';
      if (req.user.role === 'institution') {
        // Institution incharges manage their own bus-incharge logins AND their students' parent logins.
        const me = (await query('SELECT institution_id FROM users WHERE id=?', [req.user.id]))[0] || {};
        const scopedRole = ['incharge', 'parent'].includes(req.query.role) ? req.query.role : 'incharge';
        where.push('role = ?'); params.push(scopedRole);
        where.push('institution_id = ?'); params.push(me.institution_id || 0);
      } else if (req.query.role) { where.push('role = ?'); params.push(req.query.role); }
      if (where.length) sql += ' WHERE ' + where.join(' AND ');
      sql += ' ORDER BY role, name';
      res.json({ items: await query(sql, params) });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load user accounts.' }); }
  };
  // POST /api/users  { name, email, password, role, phone }
  exports.create = async (req, res) => {
    const { name, email, password, phone, institution_id } = req.body || {};
    let role = (req.body || {}).role;
    let instId = institution_id || null;
    if (req.user.role === 'institution') {
      // Institution incharge creates bus-incharge logins and (inline, from the Add Student form) parent
      // logins — always scoped to their own institution.
      if (!['incharge', 'parent'].includes(role)) role = 'incharge';
      const me = (await query('SELECT institution_id FROM users WHERE id=?', [req.user.id]))[0] || {};
      instId = me.institution_id || null;
    } else if (role === 'incharge') {
      return res.status(403).json({ error: 'Bus incharge logins are created by the institution incharge, not admin.' });
    }
    if (!name || !email || !password || !role)
      return res.status(400).json({ error: 'Name, email, password and role are required.' });
    if (!['admin', 'executive', 'institution', 'incharge', 'driver', 'parent'].includes(role))
      return res.status(400).json({ error: 'Invalid role.' });
    try {
      const hash = bcrypt.hashSync(password, 10);
      const r = await query('INSERT INTO users (name, email, phone, password, role, institution_id) VALUES (?,?,?,?,?,?)',
        [name, email, phone || null, hash, role, instId]);
      res.status(201).json({ id: r.insertId, name, email, role });
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That email is already used by another login.' });
      console.error(e); res.status(500).json({ error: 'Could not create the login.' });
    }
  };
  // PUT /api/users/:id  { name, email, role, phone, password? }   (password optional)
  exports.update = async (req, res) => {
    const { name, email, role, phone, password, institution_id } = req.body || {};
    try {
      if (req.user.role === 'institution') {
        const me = (await query('SELECT institution_id FROM users WHERE id=?', [req.user.id]))[0] || {};
        const target = (await query('SELECT role, institution_id FROM users WHERE id=?', [req.params.id]))[0];
        if (!target || !['incharge', 'parent'].includes(target.role) || String(target.institution_id) !== String(me.institution_id))
          return res.status(403).json({ error: 'You can edit only bus-incharge or parent logins of your institution.' });
      }
      const sets = [], vals = [];
      if (name)  { sets.push('name=?');  vals.push(name); }
      if (email) { sets.push('email=?'); vals.push(email); }
      if (role)  { sets.push('role=?');  vals.push(role); }
      if (phone !== undefined) { sets.push('phone=?'); vals.push(phone || null); }
      if (institution_id !== undefined) { sets.push('institution_id=?'); vals.push(institution_id || null); }
      if (password) { sets.push('password=?'); vals.push(bcrypt.hashSync(password, 10)); }
      if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });
      vals.push(req.params.id);
      await query(`UPDATE users SET ${sets.join(', ')} WHERE id=?`, vals);
      res.json({ ok: true });
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That email is already in use.' });
      console.error(e); res.status(500).json({ error: 'Could not update the login.' });
    }
  };
  // DELETE /api/users/:id
  exports.remove = async (req, res) => {
    try {
      if (req.user.role === 'institution') {
        const me = (await query('SELECT institution_id FROM users WHERE id=?', [req.user.id]))[0] || {};
        const target = (await query('SELECT role, institution_id FROM users WHERE id=?', [req.params.id]))[0];
        if (!target || !['incharge', 'parent'].includes(target.role) || String(target.institution_id) !== String(me.institution_id))
          return res.status(403).json({ error: 'You can delete only bus-incharge or parent logins of your institution.' });
      }
      await query('DELETE FROM users WHERE id=?', [req.params.id]); res.json({ ok: true });
    }
    catch (e) { console.error(e); res.status(500).json({ error: 'Could not delete the login.' }); }
  };
  return exports;
})();

/* ---- rich reports (admin): date-range + institution-wise ---- */
const rep = (() => {
  const exports = {};
  const range = (req) => {
    const to = req.query.to || new Date().toISOString().slice(0, 10);
    const from = req.query.from || to;
    const inst = req.query.institutionId || null;
    return { from, to, inst };
  };

  // Absentees over a date range (day-wise totals + per-student counts)
  exports.absentees = async (req, res) => {
    const { from, to, inst } = range(req);
    try {
      const days = await query(
        `SELECT t.trip_date AS date,
                COUNT(DISTINCT s.id) AS expected,
                COUNT(DISTINCT CASE WHEN a.status='present' THEN a.student_id END) AS present
         FROM trips t
         JOIN students s ON s.route_id = t.route_id AND (? IS NULL OR s.institution_id = ?)
         LEFT JOIN attendance a ON a.student_id = s.id AND a.attendance_date = t.trip_date AND a.status='present'
         WHERE t.trip_date BETWEEN ? AND ?
         GROUP BY t.trip_date ORDER BY t.trip_date`, [inst, inst, from, to]);
      const students = await query(
        `SELECT s.student_id, s.name, s.class_grade, i.short_name AS institution, r.route_code,
                (SELECT COUNT(DISTINCT t.trip_date) FROM trips t WHERE t.route_id = s.route_id AND t.trip_date BETWEEN ? AND ?) AS school_days,
                (SELECT COUNT(DISTINCT a.attendance_date) FROM attendance a WHERE a.student_id = s.id AND a.status='present' AND a.attendance_date BETWEEN ? AND ?) AS present_days
         FROM students s
         LEFT JOIN routes r ON r.id = s.route_id
         LEFT JOIN institutions i ON i.id = s.institution_id
         WHERE (? IS NULL OR s.institution_id = ?)
         ORDER BY s.name`, [from, to, from, to, inst, inst]);
      const rows = students.map((s) => ({ ...s, absent_days: Math.max(0, (s.school_days || 0) - (s.present_days || 0)) }))
        .sort((a, b) => b.absent_days - a.absent_days);
      res.json({ from, to,
        days: days.map((d) => ({ date: d.date, expected: Number(d.expected), present: Number(d.present), absent: Number(d.expected) - Number(d.present) })),
        students: rows });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Could not build the absentee report.' }); }
  };

  // Fuel usage over a date range (day-wise + per-bus + per-institution)
  exports.fuel = async (req, res) => {
    const { from, to, inst } = range(req);
    try {
      const days = await query(
        `SELECT fl.fuel_date AS date, SUM(fl.liters) AS liters, SUM(fl.cost) AS cost, COUNT(*) AS fills
         FROM fuel_logs fl JOIN buses b ON b.id = fl.bus_id
         WHERE fl.fuel_date BETWEEN ? AND ? AND (? IS NULL OR b.institution_id = ?)
         GROUP BY fl.fuel_date ORDER BY fl.fuel_date`, [from, to, inst, inst]);
      const byBus = await query(
        `SELECT b.registration_number, i.short_name AS institution, COUNT(fl.id) AS fills, SUM(fl.liters) AS liters, SUM(fl.cost) AS cost
         FROM fuel_logs fl JOIN buses b ON b.id = fl.bus_id LEFT JOIN institutions i ON i.id = b.institution_id
         WHERE fl.fuel_date BETWEEN ? AND ? AND (? IS NULL OR b.institution_id = ?)
         GROUP BY b.id, b.registration_number, i.short_name ORDER BY liters DESC`, [from, to, inst, inst]);
      const byInstitution = await query(
        `SELECT COALESCE(i.short_name,'Unassigned') AS institution, COUNT(fl.id) AS fills, SUM(fl.liters) AS liters, SUM(fl.cost) AS cost
         FROM fuel_logs fl JOIN buses b ON b.id = fl.bus_id LEFT JOIN institutions i ON i.id = b.institution_id
         WHERE fl.fuel_date BETWEEN ? AND ? AND (? IS NULL OR b.institution_id = ?)
         GROUP BY i.short_name ORDER BY liters DESC`, [from, to, inst, inst]);
      const num = (a, k) => a.map((r) => ({ ...r, liters: Number(r.liters || 0), cost: Number(r.cost || 0), fills: Number(r.fills || 0) }));
      res.json({ from, to, days: num(days), byBus: num(byBus), byInstitution: num(byInstitution) });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Could not build the fuel report.' }); }
  };

  // Distance travelled over a date range (day-wise + per-bus + per-institution)
  exports.distance = async (req, res) => {
    const { from, to, inst } = range(req);
    try {
      const cond = `tl.end_km IS NOT NULL AND tl.start_km IS NOT NULL AND tl.log_date BETWEEN ? AND ? AND (? IS NULL OR b.institution_id = ?)`;
      const days = await query(
        `SELECT tl.log_date AS date, SUM(tl.end_km - tl.start_km) AS km, COUNT(*) AS trips
         FROM trip_logs tl JOIN buses b ON b.id = tl.bus_id WHERE ${cond}
         GROUP BY tl.log_date ORDER BY tl.log_date`, [from, to, inst, inst]);
      const byBus = await query(
        `SELECT b.registration_number, i.short_name AS institution, COUNT(tl.id) AS trips, SUM(tl.end_km - tl.start_km) AS km
         FROM trip_logs tl JOIN buses b ON b.id = tl.bus_id LEFT JOIN institutions i ON i.id = b.institution_id WHERE ${cond}
         GROUP BY b.id, b.registration_number, i.short_name ORDER BY km DESC`, [from, to, inst, inst]);
      const byInstitution = await query(
        `SELECT COALESCE(i.short_name,'Unassigned') AS institution, COUNT(tl.id) AS trips, SUM(tl.end_km - tl.start_km) AS km
         FROM trip_logs tl JOIN buses b ON b.id = tl.bus_id LEFT JOIN institutions i ON i.id = b.institution_id WHERE ${cond}
         GROUP BY i.short_name ORDER BY km DESC`, [from, to, inst, inst]);
      const num = (a) => a.map((r) => ({ ...r, km: Number(r.km || 0), trips: Number(r.trips || 0) }));
      res.json({ from, to, days: num(days), byBus: num(byBus), byInstitution: num(byInstitution) });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Could not build the distance report.' }); }
  };

  // Maintenance / spare parts over a date range (records + per-bus + per-institution)
  exports.maintenance = async (req, res) => {
    const { from, to, inst } = range(req);
    try {
      const records = await query(
        `SELECT m.service_date, m.service_type, m.cost, m.odometer, m.notes,
                b.registration_number, COALESCE(i.short_name,'Unassigned') AS institution
         FROM maintenance_logs m JOIN buses b ON b.id = m.bus_id LEFT JOIN institutions i ON i.id = b.institution_id
         WHERE m.service_date BETWEEN ? AND ? AND (? IS NULL OR b.institution_id = ?)
         ORDER BY m.service_date DESC`, [from, to, inst, inst]);
      const byBus = await query(
        `SELECT b.registration_number, COALESCE(i.short_name,'Unassigned') AS institution, COUNT(m.id) AS jobs, SUM(m.cost) AS cost
         FROM maintenance_logs m JOIN buses b ON b.id = m.bus_id LEFT JOIN institutions i ON i.id = b.institution_id
         WHERE m.service_date BETWEEN ? AND ? AND (? IS NULL OR b.institution_id = ?)
         GROUP BY b.id, b.registration_number, i.short_name ORDER BY cost DESC`, [from, to, inst, inst]);
      const byInstitution = await query(
        `SELECT COALESCE(i.short_name,'Unassigned') AS institution, COUNT(m.id) AS jobs, SUM(m.cost) AS cost
         FROM maintenance_logs m JOIN buses b ON b.id = m.bus_id LEFT JOIN institutions i ON i.id = b.institution_id
         WHERE m.service_date BETWEEN ? AND ? AND (? IS NULL OR b.institution_id = ?)
         GROUP BY i.short_name ORDER BY cost DESC`, [from, to, inst, inst]);
      const numC = (a) => a.map((r) => ({ ...r, cost: Number(r.cost || 0), jobs: Number(r.jobs || 0) }));
      res.json({ from, to, records: records.map((r) => ({ ...r, cost: Number(r.cost || 0) })), byBus: numC(byBus), byInstitution: numC(byInstitution) });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Could not build the maintenance report.' }); }
  };

  // Trips taken by each driver over a date range (+ every trip record)
  exports.driverTrips = async (req, res) => {
    const { from, to } = range(req);
    try {
      const records = await query(
        `SELECT tl.log_date, tl.shift, tl.start_km, tl.end_km, tl.end_stop,
                u.name AS driver_name, b.registration_number
         FROM trip_logs tl LEFT JOIN users u ON u.id = tl.driver_id LEFT JOIN buses b ON b.id = tl.bus_id
         WHERE tl.log_date BETWEEN ? AND ?
         ORDER BY tl.log_date DESC, u.name, tl.shift`, [from, to]);
      const byDriver = await query(
        `SELECT u.name AS driver_name,
                COUNT(tl.id) AS trips,
                SUM(CASE WHEN tl.end_time IS NOT NULL THEN 1 ELSE 0 END) AS completed,
                SUM(CASE WHEN tl.end_km IS NOT NULL AND tl.start_km IS NOT NULL THEN tl.end_km - tl.start_km ELSE 0 END) AS km,
                COUNT(DISTINCT tl.log_date) AS days
         FROM trip_logs tl LEFT JOIN users u ON u.id = tl.driver_id
         WHERE tl.log_date BETWEEN ? AND ?
         GROUP BY u.name ORDER BY trips DESC`, [from, to]);
      res.json({ from, to,
        records: records.map(r => ({ ...r, km: (r.end_km!=null && r.start_km!=null) ? (r.end_km - r.start_km) : null })),
        byDriver: byDriver.map(d => ({ ...d, trips: Number(d.trips), completed: Number(d.completed), km: Number(d.km || 0), days: Number(d.days) })) });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Could not build the driver trips report.' }); }
  };

  return exports;
})();

/* ---- file upload (admin): accepts a base64 data URL, saves to /uploads ---- */
const uploadDir = path.join(__dirname, '..', 'uploads');
try { fs.mkdirSync(uploadDir, { recursive: true }); } catch (e) {}
const uploadHandler = (req, res) => {
  try {
    const { name, data } = req.body || {};
    if (!data) return res.status(400).json({ error: 'No file data received.' });
    const m = /^data:([^;]+);base64,(.+)$/.exec(data);
    const b64 = m ? m[2] : data;
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > 5 * 1024 * 1024) return res.status(413).json({ error: 'File too large (max 5 MB).' });
    const safe = (name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-40);
    const fname = Date.now() + '_' + safe;
    fs.writeFileSync(path.join(uploadDir, fname), buf);
    res.status(201).json({ path: '/uploads/' + fname });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Upload failed.' }); }
};

/* ---- notifications (assignment popups) ---- */
const notifs = {
  list: async (req, res) => {
    try {
      const role = req.user.role;
      let rows = [];
      if (role === 'admin' || role === 'executive') {
        rows = await query('SELECT * FROM notifications ORDER BY id DESC LIMIT 20');
      } else if (role === 'institution') {
        const me = (await query('SELECT institution_id FROM users WHERE id=?', [req.user.id]))[0] || {};
        rows = await query('SELECT * FROM notifications WHERE institution_id=? OR institution_id IS NULL ORDER BY id DESC LIMIT 20', [me.institution_id || 0]);
      } else if (role === 'incharge') {
        rows = await query('SELECT * FROM notifications WHERE incharge_id=? ORDER BY id DESC LIMIT 20', [req.user.id]);
      } else if (role === 'parent') {
        rows = await query(`SELECT n.* FROM notifications n
          WHERE n.route_id IN (SELECT route_id FROM students WHERE parent_user_id=?) ORDER BY n.id DESC LIMIT 20`, [req.user.id]);
      }
      res.json({ items: rows });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load notifications.' }); }
  },
};

const api = (() => {
const router = express.Router();


// ---- Auth ----
router.post('/auth/login', auth.login);
router.get('/auth/me', authenticate, auth.me);

// ---- Trips & attendance (bus incharge + admin) ----
router.get('/trips/today', authenticate, requireRole('incharge', 'admin'), att.todayTrip);
router.get('/trips/:tripId/roster', authenticate, requireRole('incharge', 'admin'), att.roster);
router.post('/attendance/mark', authenticate, requireRole('incharge', 'admin'), att.mark);
router.post('/attendance/submit', authenticate, requireRole('incharge', 'admin'), att.submit);
router.post('/trips/:tripId/location', authenticate, requireRole('incharge', 'driver', 'admin'), fleet.pushLocation);

// ---- Entry modules (admin only): buses, drivers, students, routes, stops ----
['institutions', 'buses', 'drivers', 'students', 'routes', 'stops', 'maintenance_logs', 'tyres'].forEach((t) => {
  const writers = ['students', 'routes', 'stops'].includes(t) ? ['admin', 'institution'] : ['admin'];
  router.get(`/${t}`, authenticate, crud.list(t));                              // read: any signed-in user
  router.post(`/${t}`, authenticate, requireRole(...writers), crud.create(t));  // write: admin (+institution for students)
  router.put(`/${t}/:id`, authenticate, requireRole(...writers), crud.update(t));
  router.delete(`/${t}/:id`, authenticate, requireRole(...writers), crud.remove(t));
});

// ---- Fleet: FC alerts, assignments, reference lists (admin) ----
router.get('/fleet/alerts', authenticate, requireRole('admin','executive','institution'), fleet.alerts);
router.get('/fleet/refs', authenticate, requireRole('admin','executive','institution'), fleet.refs);
router.get('/assignments', authenticate, requireRole('admin','executive','institution'), fleet.assignments);
router.post('/assignments', authenticate, requireRole('admin','institution'), fleet.assign);

// ---- Parent ----
router.get('/parent/me', authenticate, requireRole('parent', 'admin'), fleet.parentView);

// ---- Driver module (trip start/end odometer + diesel) ----
router.get('/driver/buses', authenticate, requireRole('driver', 'admin'), driver.buses);
router.get('/driver/me', authenticate, requireRole('driver', 'admin'), driver.me);
router.get('/driver/open', authenticate, requireRole('driver', 'admin'), driver.open);
router.post('/driver/trip/start', authenticate, requireRole('driver', 'admin'), driver.startTrip);
router.post('/driver/trip/end', authenticate, requireRole('driver', 'admin'), driver.endTrip);
router.post('/driver/fuel', authenticate, requireRole('driver', 'admin'), driver.addFuel);
router.get('/driver/logs', authenticate, requireRole('driver', 'admin'), driver.logs);

// ---- User accounts / logins (admin only) ----
router.get('/users', authenticate, requireRole('admin','institution'), users.list);
router.post('/users', authenticate, requireRole('admin','institution'), users.create);
router.put('/users/:id', authenticate, requireRole('admin','institution'), users.update);
router.delete('/users/:id', authenticate, requireRole('admin','institution'), users.remove);

// ---- Admin reporting ----
router.get('/dashboard', authenticate, requireRole('admin','executive'), dash.summary);
router.get('/reports/attendance', authenticate, requireRole('admin','executive'), att.report);
router.get('/reports/fuel', authenticate, requireRole('admin','executive'), driver.fuelReport);
router.get('/reports/absentees', authenticate, requireRole('admin','executive'), rep.absentees);
router.get('/reports/fuel-usage', authenticate, requireRole('admin','executive'), rep.fuel);
router.get('/reports/distance', authenticate, requireRole('admin','executive'), rep.distance);
router.get('/reports/maintenance', authenticate, requireRole('admin','executive'), rep.maintenance);
router.get('/reports/driver-trips', authenticate, requireRole('admin','executive'), rep.driverTrips);
router.post('/fuel', authenticate, requireRole('admin'), driver.addFuel);
router.post('/upload', authenticate, requireRole('admin','institution'), uploadHandler);
router.get('/notifications', authenticate, notifs.list);
router.get('/fuel/bus/:busId', authenticate, requireRole('admin','executive'), driver.busFuel);
router.get('/attendance/daily/:date', authenticate, requireRole('admin'), att.daily);

return router;
})();

/* ---- server ---- */
const app = express();
app.use(cors());
app.use(express.json());
app.use('/api', api);
app.get('/api/health', (req, res) => res.json({ ok: true, service: 'nadar-tms' }));

// Serve the PWA from the sibling "app" folder.
const APP_DIR = path.join(__dirname, '..', 'app');
const INDEX = path.join(APP_DIR, 'index.html');
app.use('/uploads', express.static(uploadDir));
app.use('/', express.static(APP_DIR));

// Any non-API GET falls back to the app's index.html (so deep links / refreshes work).
// If the app folder is missing, say so clearly instead of a cryptic 404.
app.get(/^\/(?!api(\/|$)).*/, (req, res) => {
  if (fs.existsSync(INDEX)) return res.sendFile(INDEX);
  res.status(500).send(
    'Nadar TMS: the "app" folder was not found next to "backend".\n' +
    'Make sure you extracted the whole zip so the structure is:\n' +
    '  nadar-tms/backend/server.js\n  nadar-tms/app/index.html'
  );
});

// Unknown API routes -> clear JSON 404 (not the HTML app).
app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown API route: ' + req.method + ' ' + req.originalUrl }));

const PORT = process.env.PORT || 5000;
app.listen(PORT, '0.0.0.0', () => {
  const os = require('os');
  const nets = os.networkInterfaces();
  const lan = [];
  for (const name of Object.keys(nets))
    for (const ni of nets[name] || [])
      if (ni.family === 'IPv4' && !ni.internal) lan.push(ni.address);
  console.log('\n  Nadar TMS running');
  console.log('  On this PC      : http://localhost:' + PORT + '/');
  lan.forEach((ip) => console.log('  On phone/Wi-Fi  : http://' + ip + ':' + PORT + '/'));
  console.log('\n  Open the phone/Wi-Fi address on other devices (include the :' + PORT + ' port).');
  console.log('  If a phone says cannot be reached, allow TCP ' + PORT + ' through Windows Firewall.\n');
});
