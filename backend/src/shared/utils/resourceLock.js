const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

// The unique _id serializes short writes across processes on standalone MongoDB too.
async function acquireResourceLock(id, conflict) {
  const locks = mongoose.connection.collection('resource_locks');
  const ownerId = randomUUID();
  try {
    await locks.updateOne(
      { _id: id, expiresAt: { $lte: new Date() } },
      { $set: { ownerId, expiresAt: new Date(Date.now() + 120000) } },
      { upsert: true }
    );
  } catch (err) {
    if (err.code !== 11000) throw err;
    throw conflict;
  }
  return () => locks.deleteOne({ _id: id, ownerId });
}

module.exports = { acquireResourceLock };
