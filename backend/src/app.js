const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const mongoose = require('mongoose');

const env = require('./config/env');
const { isReplicaSetSupported } = require('./config/db');
const { sendSuccess } = require('./shared/utils/apiResponse');
const { errorHandler, notFoundHandler } = require('./shared/middlewares/error.middleware');
const authRoutes = require('./auth/auth.routes');
const notificationsRoutes = require('./auth/notifications.routes');

const app = express();

app.use(
  helmet({
    crossOriginResourcePolicy: false,
    contentSecurityPolicy: false,
  })
);

app.use(
  cors({
    origin: env.clientOrigin,
    credentials: true,
  })
);

if (env.nodeEnv !== 'test') {
  app.use(morgan('dev'));
}

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

async function handleHealth(req, res) {
  const replicaSet = await isReplicaSetSupported();
  return sendSuccess(
    res,
    {
      status: 'ok',
      nodeEnv: env.nodeEnv,
      dbReadyState: mongoose.connection.readyState,
      replicaSetSupported: replicaSet,
      aiFallbackMode: env.aiFallbackMode,
      timestamp: new Date().toISOString(),
    },
    'SmartLib AI API is running'
  );
}

app.get('/health', handleHealth);
app.get('/api/v1/health', handleHealth);

app.use('/images', express.static(path.join(env.uploadsDir, 'public-images'), {
  index: false, redirect: false, maxAge: '1d', immutable: true,
}));

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/notifications', notificationsRoutes);

const MODULE_DIRS = ['m1-loans', 'm3-digital', 'm4-rag-ai', 'm5-syllabus'];
const cronRegistrars = [];

for (const dir of MODULE_DIRS) {
  const moduleIndexPath = path.join(__dirname, 'modules', dir, 'index.js');
  if (fs.existsSync(moduleIndexPath)) {
    const mod = require(moduleIndexPath);
    if (mod && mod.router) {
      app.use('/api/v1', mod.router);
    } else if (typeof mod === 'function') {
      app.use('/api/v1', mod);
    }

    if (mod && typeof mod.registerCronJobs === 'function') {
      cronRegistrars.push({ name: dir, register: mod.registerCronJobs });
    }
  }
}

function registerCronJobs() {
  for (const entry of cronRegistrars) {
    try {
      entry.register();
    } catch (err) {
      console.error(`[Cron] Failed to register jobs for ${entry.name}:`, err);
    }
  }
}

app.use(notFoundHandler);
app.use(errorHandler);

app.registerCronJobs = registerCronJobs;

module.exports = app;
module.exports.registerCronJobs = registerCronJobs;
