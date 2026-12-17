import "dotenv/config";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import session from "express-session";
import SQLiteStoreFactory from "connect-sqlite3";
import Database from "better-sqlite3";
import Razorpay from "razorpay";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === "production";

if (isProd && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
  throw new Error("Set a SESSION_SECRET of at least 32 characters before production.");
}
if (isProd) app.set("trust proxy", 1);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

const db = new Database(process.env.DB_FILE || path.join(__dirname, "saumrag.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'check' CHECK(status IN ('available','booked','maintenance','check')),
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    razorpay_order_id TEXT NOT NULL UNIQUE,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'created',
    payment_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

const seedVehicle = db.prepare("INSERT OR IGNORE INTO vehicles (name, category, status) VALUES (?, ?, 'check')");
seedVehicle.run('Mahindra XUV500 W6 (2017)', 'Comfort SUV');
seedVehicle.run('Mahindra Bolero', 'Utility');
seedVehicle.run('Maruti Ertiga', 'Family Travel');

const SQLiteStore = SQLiteStoreFactory(session);
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: __dirname }),
  name: "saumrag.sid",
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: isProd, maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });
const payLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false });

function validPhone(phone) { return /^[6-9]\d{9}$/.test(String(phone || "")); }
function requireLogin(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: "कृपया पहले लॉगिन करें।" });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session.isAdmin) return res.status(401).json({ error: "Admin login आवश्यक है।" });
  next();
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function getRazorpay() {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    throw new Error("Razorpay API keys अभी configure नहीं हैं।");
  }
  return new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
}

app.post("/api/auth/register", authLimiter, async (req, res) => {
  try {
    const { name, phone, password } = req.body || {};
    if (!name || String(name).trim().length < 2 || String(name).length > 80) return res.status(400).json({ error: "सही नाम दर्ज करें।" });
    if (!validPhone(phone)) return res.status(400).json({ error: "सही 10 अंकों का मोबाइल नंबर दर्ज करें।" });
    if (typeof password !== "string" || password.length < 8 || password.length > 72) return res.status(400).json({ error: "पासवर्ड कम से कम 8 अक्षर का होना चाहिए।" });
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare("INSERT INTO users (name, phone, password_hash) VALUES (?, ?, ?)").run(String(name).trim(), phone, hash);
    req.session.userId = Number(info.lastInsertRowid);
    res.status(201).json({ message: "आपका अकाउंट बन गया है।", user: { name: String(name).trim(), phone } });
  } catch (e) {
    if (String(e.message).includes("UNIQUE")) return res.status(409).json({ error: "यह मोबाइल नंबर पहले से रजिस्टर है।" });
    res.status(500).json({ error: "Registration नहीं हो सका।" });
  }
});

app.post("/api/auth/login", authLimiter, async (req, res) => {
  const { phone, password } = req.body || {};
  if (!validPhone(phone) || typeof password !== "string") return res.status(400).json({ error: "मोबाइल नंबर और पासवर्ड जाँचें।" });
  const user = db.prepare("SELECT * FROM users WHERE phone = ?").get(phone);
  if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "मोबाइल नंबर या पासवर्ड गलत है।" });
  req.session.userId = user.id;
  res.json({ message: `स्वागत है, ${user.name}!`, user: { name: user.name, phone: user.phone } });
});

app.post("/api/auth/logout", requireLogin, (req, res) => {
  req.session.destroy(() => res.json({ message: "आप लॉगआउट हो गए हैं।" }));
});

app.get("/api/auth/me", requireLogin, (req, res) => {
  const user = db.prepare("SELECT name, phone FROM users WHERE id = ?").get(req.session.userId);
  if (!user) return res.status(401).json({ error: "Account नहीं मिला।" });
  res.json({ user });
});

app.get('/api/vehicles', (_req, res) => {
  const vehicles = db.prepare('SELECT id, name, category, status, note, updated_at FROM vehicles ORDER BY id').all();
  res.json({ vehicles });
});
app.post('/api/admin/login', authLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD) return res.status(503).json({ error: 'Admin credentials .env में configure नहीं हैं।' });
  if (!safeEqual(username, process.env.ADMIN_USERNAME) || !safeEqual(password, process.env.ADMIN_PASSWORD)) return res.status(401).json({ error: 'Admin username या password गलत है।' });
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: 'Session शुरू नहीं हो सका।' });
    req.session.isAdmin = true;
    res.json({ message: 'Admin login सफल।' });
  });
});
app.get('/api/admin/vehicles', requireAdmin, (_req, res) => {
  res.json({ vehicles: db.prepare('SELECT id, name, category, status, note, updated_at FROM vehicles ORDER BY id').all() });
});
app.patch('/api/admin/vehicles/:id', requireAdmin, (req, res) => {
  const { status, note } = req.body || {};
  if (!['available', 'booked', 'maintenance', 'check'].includes(status)) return res.status(400).json({ error: 'स्थिति सही चुनें।' });
  const cleanNote = String(note || '').trim().slice(0, 160);
  const result = db.prepare('UPDATE vehicles SET status = ?, note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, cleanNote, Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: 'गाड़ी नहीं मिली।' });
  res.json({ message: 'गाड़ी की उपलब्धता अपडेट हो गई।' });
});
app.post('/api/admin/logout', requireAdmin, (req, res) => req.session.destroy(() => res.json({ message: 'Admin logout हो गया।' })));

app.post("/api/payments/create-order", payLimiter, async (req, res) => {
  try {
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000) return res.status(400).json({ error: "भुगतान राशि ₹1 से ₹1,00,000 के बीच होनी चाहिए।" });
    const rz = getRazorpay();
    const order = await rz.orders.create({ amount: amount * 100, currency: "INR", receipt: `st_${Date.now()}` });
    db.prepare("INSERT INTO payments (user_id, razorpay_order_id, amount) VALUES (?, ?, ?)").run(req.session.userId || null, order.id, amount);
    res.json({ keyId: process.env.RAZORPAY_KEY_ID, orderId: order.id, amount: order.amount, currency: order.currency });
  } catch (e) {
    res.status(503).json({ error: e.message || "Payment order नहीं बन सका।" });
  }
});

app.post("/api/payments/verify", payLimiter, (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return res.status(400).json({ error: "Payment verification data अधूरा है।" });
  const row = db.prepare("SELECT * FROM payments WHERE razorpay_order_id = ?").get(razorpay_order_id);
  if (!row) return res.status(404).json({ error: "Payment order नहीं मिला।" });
  try {
    const expected = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET || "")
      .update(`${razorpay_order_id}|${razorpay_payment_id}`).digest("hex");
    const a = Buffer.from(expected), b = Buffer.from(String(razorpay_signature));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(400).json({ error: "Payment signature सही नहीं है।" });
    db.prepare("UPDATE payments SET status = 'verified', payment_id = ? WHERE razorpay_order_id = ?").run(razorpay_payment_id, razorpay_order_id);
    res.json({ message: "भुगतान की signature verification सफल हुई। Razorpay dashboard में settlement/status भी जाँचें।" });
  } catch {
    res.status(400).json({ error: "Payment verify नहीं हो सका।" });
  }
});

app.get("/api/health", (_req, res) => res.json({ status: "ok", app: "Saumrag Travels" }));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.listen(PORT, () => console.log(`Saumrag Travels running on http://localhost:${PORT}`));
