import "dotenv/config";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import pg from "pg";
import Razorpay from "razorpay";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === "production";

if (isProd && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
  throw new Error("Set a SESSION_SECRET of at least 32 characters before production.");
}
if (isProd && !process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL to your PostgreSQL connection string before production.");
}
if (isProd) app.set("trust proxy", 1);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "disable" ? false : (isProd ? { rejectUnauthorized: false } : undefined),
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

await pool.query(`
  CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS vehicles (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'check' CHECK(status IN ('available','booked','maintenance','check')),
    note TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS payments (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    razorpay_order_id TEXT NOT NULL UNIQUE,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'created',
    payment_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

await pool.query(`INSERT INTO vehicles (name, category) VALUES
  ('Mahindra XUV500 W6 (2017)', 'Comfort SUV'),
  ('Mahindra Bolero', 'Utility'),
  ('Maruti Ertiga', 'Family Travel')
  ON CONFLICT (name) DO NOTHING`);

const PgStore = connectPgSimple(session);
const pgStore = new PgStore({ pool, createTableIfMissing: true, tableName: "user_sessions" });

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use(session({
  store: pgStore,
  name: "saumrag.sid",
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: isProd, maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });
const payLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false });
function validPhone(phone) { return /^[6-9]\d{9}$/.test(String(phone || "")); }
function requireLogin(req, res, next) { if (!req.session.userId) return res.status(401).json({ error: "कृपया पहले लॉगिन करें।" }); next(); }
function requireAdmin(req, res, next) { if (!req.session.isAdmin) return res.status(401).json({ error: "Admin login आवश्यक है।" }); next(); }
function safeEqual(a, b) {
  const x = Buffer.from(String(a || "")); const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function getRazorpay() {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) throw new Error("Razorpay API keys अभी configure नहीं हैं।");
  return new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
}

app.post("/api/auth/register", authLimiter, async (req, res) => {
  try {
    const { name, phone, password } = req.body || {};
    if (!name || String(name).trim().length < 2 || String(name).length > 80) return res.status(400).json({ error: "सही नाम दर्ज करें।" });
    if (!validPhone(phone)) return res.status(400).json({ error: "सही 10 अंकों का मोबाइल नंबर दर्ज करें।" });
    if (typeof password !== "string" || password.length < 8 || password.length > 72) return res.status(400).json({ error: "पासवर्ड कम से कम 8 अक्षर का होना चाहिए।" });
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query("INSERT INTO users (name, phone, password_hash) VALUES ($1, $2, $3) RETURNING id", [String(name).trim(), phone, hash]);
    req.session.userId = Number(result.rows[0].id);
    res.status(201).json({ message: "आपका अकाउंट बन गया है।", user: { name: String(name).trim(), phone } });
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "यह मोबाइल नंबर पहले से रजिस्टर है।" });
    console.error("Registration error:", e); res.status(500).json({ error: "Registration नहीं हो सका।" });
  }
});

app.post("/api/auth/login", authLimiter, async (req, res) => {
  const { phone, password } = req.body || {};
  if (!validPhone(phone) || typeof password !== "string") return res.status(400).json({ error: "मोबाइल नंबर और पासवर्ड जाँचें।" });
  try {
    const result = await pool.query("SELECT * FROM users WHERE phone = $1", [phone]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "मोबाइल नंबर या पासवर्ड गलत है।" });
    req.session.userId = Number(user.id);
    res.json({ message: `स्वागत है, ${user.name}!`, user: { name: user.name, phone: user.phone } });
  } catch (e) { console.error("Login error:", e); res.status(500).json({ error: "Login नहीं हो सका।" }); }
});

app.post("/api/auth/logout", requireLogin, (req, res) => req.session.destroy(() => res.json({ message: "आप लॉगआउट हो गए हैं।" })));
app.get("/api/auth/me", requireLogin, async (req, res) => {
  try { const r = await pool.query("SELECT name, phone FROM users WHERE id = $1", [req.session.userId]); if (!r.rows[0]) return res.status(401).json({ error: "Account नहीं मिला।" }); res.json({ user: r.rows[0] }); }
  catch (e) { console.error(e); res.status(500).json({ error: "Account जानकारी नहीं मिल सकी।" }); }
});

app.get("/api/vehicles", async (_req, res) => {
  try { const r = await pool.query("SELECT id, name, category, status, note, updated_at FROM vehicles ORDER BY id"); res.json({ vehicles: r.rows }); }
  catch (e) { console.error(e); res.status(500).json({ error: "गाड़ियों की जानकारी नहीं मिल सकी।" }); }
});
app.post("/api/admin/login", authLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD) return res.status(503).json({ error: "Admin credentials configure नहीं हैं।" });
  if (!safeEqual(username, process.env.ADMIN_USERNAME) || !safeEqual(password, process.env.ADMIN_PASSWORD)) return res.status(401).json({ error: "Admin username या password गलत है।" });
  req.session.regenerate(err => { if (err) return res.status(500).json({ error: "Session शुरू नहीं हो सका।" }); req.session.isAdmin = true; res.json({ message: "Admin login सफल।" }); });
});
app.get("/api/admin/vehicles", requireAdmin, async (_req, res) => {
  try { const r = await pool.query("SELECT id, name, category, status, note, updated_at FROM vehicles ORDER BY id"); res.json({ vehicles: r.rows }); }
  catch (e) { console.error(e); res.status(500).json({ error: "गाड़ियों की जानकारी नहीं मिल सकी।" }); }
});
app.patch("/api/admin/vehicles/:id", requireAdmin, async (req, res) => {
  const { status, note } = req.body || {};
  if (!["available", "booked", "maintenance", "check"].includes(status)) return res.status(400).json({ error: "स्थिति सही चुनें।" });
  try {
    const r = await pool.query("UPDATE vehicles SET status = $1, note = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3 RETURNING id", [status, String(note || "").trim().slice(0, 160), Number(req.params.id)]);
    if (!r.rowCount) return res.status(404).json({ error: "गाड़ी नहीं मिली।" });
    res.json({ message: "गाड़ी की उपलब्धता अपडेट हो गई।" });
  } catch (e) { console.error(e); res.status(500).json({ error: "गाड़ी की स्थिति अपडेट नहीं हुई।" }); }
});
app.post("/api/admin/logout", requireAdmin, (req, res) => req.session.destroy(() => res.json({ message: "Admin logout हो गया।" })));

app.post("/api/payments/create-order", payLimiter, async (req, res) => {
  try {
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000) return res.status(400).json({ error: "भुगतान राशि ₹1 से ₹1,00,000 के बीच होनी चाहिए।" });
    const rz = getRazorpay();
    const order = await rz.orders.create({ amount: amount * 100, currency: "INR", receipt: `st_${Date.now()}` });
    await pool.query("INSERT INTO payments (user_id, razorpay_order_id, amount) VALUES ($1, $2, $3)", [req.session.userId || null, order.id, amount]);
    res.json({ keyId: process.env.RAZORPAY_KEY_ID, orderId: order.id, amount: order.amount, currency: order.currency });
  } catch (e) { console.error("Payment order error:", e); res.status(503).json({ error: e.message || "Payment order नहीं बन सका।" }); }
});
app.post("/api/payments/verify", payLimiter, async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return res.status(400).json({ error: "Payment verification data अधूरा है।" });
  try {
    const found = await pool.query("SELECT * FROM payments WHERE razorpay_order_id = $1", [razorpay_order_id]);
    if (!found.rows[0]) return res.status(404).json({ error: "Payment order नहीं मिला।" });
    const expected = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET || "").update(`${razorpay_order_id}|${razorpay_payment_id}`).digest("hex");
    const a = Buffer.from(expected), b = Buffer.from(String(razorpay_signature));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(400).json({ error: "Payment signature सही नहीं है।" });
    await pool.query("UPDATE payments SET status = 'verified', payment_id = $1 WHERE razorpay_order_id = $2", [razorpay_payment_id, razorpay_order_id]);
    res.json({ message: "भुगतान की signature verification सफल हुई। Razorpay dashboard में settlement/status भी जाँचें।" });
  } catch (e) { console.error("Payment verification error:", e); res.status(500).json({ error: "Payment verify नहीं हो सका।" }); }
});

app.get("/api/health", (_req, res) => res.json({ status: "ok", app: "Saumrag Travels", database: "postgresql" }));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.listen(PORT, () => console.log(`Saumrag Travels running on port ${PORT}`));
