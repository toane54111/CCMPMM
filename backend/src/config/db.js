const mongoose = require('mongoose');
const env = require('./env');
const { SystemPolicy } = require('../models');

let cachedReplicaSetSupport = null;

/**
 * Check whether the connected MongoDB deployment supports multi-document ACID transactions.
 * Standalone MongoDB instances have no `setName` in `hello` command response.
 */
async function isReplicaSetSupported(forceRefresh = false) {
  if (!forceRefresh && cachedReplicaSetSupport !== null) {
    return cachedReplicaSetSupport;
  }

  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return false;
  }

  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    cachedReplicaSetSupport = Boolean(hello && hello.setName);
  } catch (err) {
    cachedReplicaSetSupport = false;
  }

  return cachedReplicaSetSupport;
}

/**
 * Execute callback inside a Mongoose transaction if Replica Set / Atlas is active,
 * otherwise execute directly with `null` session for Standalone MongoDB compatibility.
 */
async function withSafeTransaction(fn) {
  const supportsTx = await isReplicaSetSupported();
  if (!supportsTx) {
    return fn(null);
  }

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Ensure singleton SystemPolicy document (`key: 'DEFAULT_POLICY'`) exists.
 */
async function ensureDefaultPolicy() {
  return SystemPolicy.findOneAndUpdate(
    { key: 'DEFAULT_POLICY' },
    { $setOnInsert: { key: 'DEFAULT_POLICY' } },
    { upsert: true, new: true }
  );
}

/**
 * Connect to MongoDB and initialize singleton default policy.
 */
async function connectDB(uri = env.mongoUri) {
  cachedReplicaSetSupport = null;
  if (mongoose.connection.readyState === 1) {
    await ensureDefaultPolicy();
    return mongoose.connection;
  }

  await mongoose.connect(uri);
  await isReplicaSetSupported(true);
  await ensureDefaultPolicy();
  return mongoose.connection;
}

async function disconnectDB() {
  cachedReplicaSetSupport = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = {
  connectDB,
  disconnectDB,
  isReplicaSetSupported,
  withSafeTransaction,
  ensureDefaultPolicy,
};
