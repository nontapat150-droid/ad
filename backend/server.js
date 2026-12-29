require('./config/env');
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

// ── GLOBAL CRASH LOGGER FOR z.com ──
const logFile = path.join(__dirname, 'startup_debug.log');
fs.appendFileSync(logFile, `\n[${new Date().toISOString()}] === SERVER STARTING ===\n`);
process.on('uncaughtException', (err) => {
  fs.appendFileSync(logFile, `[UNCAUGHT EXCEPTION] ${err.stack || err}\n`);
});
process.on('unhandledRejection', (reason) => {
  fs.appendFileSync(logFile, `[UNHANDLED REJECTION] ${reason.stack || reason}\n`);
});

const pool = require('./config/db');

// ── Route Modules (Admin Inventory & Roster System) ─────────
const authRouter = require('./routes/auth');
const customersRouter = require('./routes/customers');
const inventoryRouter = require('./routes/inventory');
const usersRouter = require('./routes/users');
const settingsRouter = require('./routes/settings');
const uploadRouter = require('./routes/upload');
const { fibreRouter, fibreWebhook, ensureFibreSchema } = require('./routes/fibre');

const app = express();
const PORT = process.env.PORT || 3001;

// ── Ensure uploads folder exists ────────────────────────────
const uploadDir = path.join(__dirname, process.env.UPLOAD_DIR || 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

// ── Middleware ──────────────────────────────────────────────
app.use(cors({
  origin: process.env.FRONTEND_ORIGIN || 'https://bonusais.com',
  credentials: true,
}));
// LINE signature verification requires exact raw request bytes before express.json().
app.use('/api/fibre/line/webhook', express.raw({ type: 'application/json', limit: '256kb' }), fibreWebhook);
app.use('/fibre/line/webhook', express.raw({ type: 'application/json', limit: '256kb' }), fibreWebhook);
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Serve uploaded files statically
app.use('/uploads', express.static(uploadDir));
app.use('/api/uploads', express.static(uploadDir)); // Fallback for PM2/Nginx proxy setups

// ── Health Check ────────────────────────────────────────────
app.get('/health', async (req, res) => {
  const db = await pool.checkConnection()
    .catch((err) => ({
      ok: false,
      ...pool.getConnectionInfo(),
      error: pool.formatError(err),
    }));

  res.status(db.ok ? 200 : 503).json({
    status: db.ok ? 'ok' : 'db_unavailable',
    service: 'BOU Operations API',
    version: '1.0.0',
    ts: new Date().toISOString(),
    db,
  });
});

// ── API Routes ──────────────────────────────────────────────
const apiRouter = express.Router();
apiRouter.use('/auth', authRouter);
apiRouter.use('/customers', customersRouter);
apiRouter.use('/inventory', inventoryRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/settings', settingsRouter);
apiRouter.use('/upload', uploadRouter);
apiRouter.use('/fibre', fibreRouter);

// เพื่อแก้ปัญหา cPanel Passenger ตัด /api ออก
app.use('/api', apiRouter);
app.use('/', apiRouter);

async function ensureAppSchema() {
  try {
    await pool.checkConnection();
    const { ensureTeamsSchema } = require('./utils/teamsSchema');
    await ensureTeamsSchema(pool);
    console.log('✅ teams schema ready');
    await ensureFibreSchema();
    console.log('✅ fibre schema ready');
  } catch (err) {
    console.error('App schema bootstrap failed:', pool.formatError(err));
  }
}

ensureAppSchema();

function shutdown(signal) {
  console.log(`Shutting down (${signal})`);
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// ── 404 handler ─────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
});

// ── Global error handler ─────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

// ── Start ────────────────────────────────────────────────────
const listenPort = process.env.PORT || PORT;
if (process.env.PASSENGER_APP_ENV) {
  app.listen('passenger');
} else {
  app.listen(listenPort, () => {
    console.log(`\n🚀 BOU API running on port ${listenPort}\n`);
  });
}

module.exports = app;
