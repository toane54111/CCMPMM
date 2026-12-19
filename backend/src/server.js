const fs = require('fs');
const http = require('http');
const env = require('./config/env');
const { connectDB, disconnectDB } = require('./config/db');
const { initSocket } = require('./shared/services/socket.service');
const app = require('./app');

function ensureStorageDirectories() {
  fs.mkdirSync(env.storagePdfsDir, { recursive: true });
  fs.mkdirSync(env.uploadsDir, { recursive: true });
}

async function startServer() {
  ensureStorageDirectories();
  await connectDB(env.mongoUri);

  const httpServer = http.createServer(app);
  initSocket(httpServer);

  if (typeof app.registerCronJobs === 'function') {
    app.registerCronJobs();
  }

  try {
    const { recoverStaleIngestions } = require('./modules/m4-rag-ai/ingestion.service');
    const recovered = await recoverStaleIngestions();
    if (recovered > 0) {
      console.log(`[SmartLib AI] Recovered ${recovered} stale AI ingestion job(s)`);
    }
  } catch (err) {
    console.warn('[SmartLib AI] Could not recover stale ingestions:', err.message);
  }

  httpServer.listen(env.port, () => {
    console.log(`[SmartLib AI] Server listening on http://localhost:${env.port} (${env.nodeEnv})`);
  });

  const shutdown = async (signal) => {
    console.log(`[SmartLib AI] Received ${signal}, shutting down cleanly...`);
    httpServer.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return httpServer;
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[SmartLib AI] Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { startServer };
