import http from 'http';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { Server as SocketServer } from 'socket.io';
import { config, assertProductionConfig } from './config.js';
import { initializeStore, state } from './store/db.js';
import { flushStateSave } from './store/repository.js';
import { loadAppStateFromPg, saveAppStateToPg } from './store/pgRepository.js';
import { verifyJwt } from './middleware/auth.js';
import { createApiRouter } from './routes/api.js';
import { startLiveSimulator, stopLiveSimulator } from './services/simulator.js';
import { startGpsTcpListeners, stopGpsTcpListeners } from './services/tcpListener.js';
import { startWatchdogScheduler, stopWatchdogScheduler } from './services/scheduler.js';
import { joinSocketTenantRooms } from './services/socketRooms.js';

declare module 'http' {
  interface IncomingMessage {
    rawBody?: string;
  }
}

assertProductionConfig();
const init = initializeStore();
console.log(`[VandeTrack Store] Mode=${init.mode} loadedFromDisk=${init.loadedFromDisk}`);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const server = http.createServer(app);

const io = new SocketServer(server, {
  cors: {
    origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  },
});

io.use((socket, next) => {
  const token =
    typeof socket.handshake.auth?.token === 'string'
      ? socket.handshake.auth.token
      : typeof socket.handshake.headers.authorization === 'string'
      ? socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '')
      : undefined;
  const payload = verifyJwt(token);
  if (payload) {
    socket.data.auth = payload;
    return next();
  }
  if (token) {
    return next(new Error('Invalid authentication token'));
  }
  if (config.isProd) {
    return next(new Error('Unauthorized'));
  }
  next();
});

// Standard HTTP security headers
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (config.isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(
  cors({
    origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
  })
);
app.use(
  express.json({
    limit: '5mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);

app.get('/', (req, res) => {
  const accept = req.header('Accept') || '';
  if (accept.includes('text/html') && req.query.format !== 'json') {
    const host = (req.hostname || 'localhost').replace(/[^a-zA-Z0-9.:-]/g, '');
    const primaryCorsOrigin = config.corsOrigin.split(',').map((s) => s.trim()).find((s) => /^https?:\/\//i.test(s));
    const webUrl = config.isProd
      ? (primaryCorsOrigin || `https://${host.replace(/^api\./i, 'app.')}`)
      : `http://${host}:3005`;
    const webLabel = config.isProd ? webUrl : `${host}:3005`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>VandeTrack API Server</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:#f6faf7;color:#10201a;padding:20px}
    .card{max-width:420px;width:100%;background:#fff;border:1px solid #e2ece5;border-radius:20px;padding:28px;text-align:center;box-shadow:0 12px 32px rgba(16,32,26,.08)}
    .badge{display:inline-block;background:#e8f5ee;color:#0e7a3d;font-weight:700;font-size:12px;padding:4px 12px;border-radius:999px;margin-bottom:12px}
    h1{margin:0 0 8px;font-size:22px}
    p{margin:0 0 18px;font-size:14px;color:#5c6f64;line-height:1.5}
    a.btn{display:block;background:#0e7a3d;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:12px;margin-bottom:10px}
    a.sub{display:inline-block;color:#f2790d;font-size:13px;font-weight:600;text-decoration:none}
    code{background:#f1f5f2;padding:2px 6px;border-radius:6px;font-size:12px}
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">API Running · Port ${config.port}</div>
    <h1>VandeTrack Backend API</h1>
    <p>You opened the backend API endpoint.<br/>Tap below to open the VandeTrack Web App (<code>${webLabel}</code>):</p>
    <a class="btn" href="${webUrl}">Open VandeTrack Web App</a>
    <a class="sub" href="/api/health">View /api/health status</a>
  </div>
</body>
</html>`);
  }
  res.json({
    service: 'VandeTrack GPS & Fleet Management API',
    version: '2.1.0',
    protocols: ['AIS140', 'GT06'],
    simulatorEnabled: config.simulatorEnabled,
    webAppHint: `http://${req.hostname || 'localhost'}:3005`,
    docs: '/api/health',
  });
});

app.use('/api', createApiRouter(io));

// Safe global error handler (never leaks stack traces)
app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON request body.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload exceeds 5 MB limit.' });
  }
  const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  console.error('[VandeTrack API Error]', err?.message || err);
  res.status(status).json({ error: status === 500 ? 'Internal server error.' : err.message });
});

io.on('connection', (socket) => {
  joinSocketTenantRooms(socket, socket.data.auth, state.tenants);
  socket.emit('connected', {
    service: 'vandetrack-ws',
    time: new Date().toISOString(),
    authenticated: Boolean(socket.data.auth),
  });
});

startLiveSimulator(io);
startGpsTcpListeners(io);
startWatchdogScheduler(io);

const shutdown = async () => {
  console.log('\n[VandeTrack] Shutting down cleanly...');
  stopLiveSimulator();
  stopWatchdogScheduler();
  await stopGpsTcpListeners();
  if (config.databaseUrl) {
    await saveAppStateToPg(state);
  } else {
    flushStateSave(state);
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
process.on('unhandledRejection', (reason) => {
  console.error('[VandeTrack UnhandledRejection]', reason instanceof Error ? reason.message : reason);
});
process.on('uncaughtException', (err) => {
  console.error('[VandeTrack UncaughtException]', err?.message || err);
  try {
    flushStateSave(state);
  } catch {
    // Best-effort flush before exit
  }
  process.exit(1);
});

async function bootstrapServer() {
  if (config.databaseUrl) {
    const restored = await loadAppStateFromPg(state);
    console.log(`[VandeTrack PG] Snapshot restored=${restored}`);
  }
  server.listen(config.port, '0.0.0.0', () => {
    console.log(`VandeTrack API + WebSocket listening on http://0.0.0.0:${config.port}`);
  });
}

void bootstrapServer();
