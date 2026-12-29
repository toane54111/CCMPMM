// Run after a backup. This intentionally does not start Express, cron, seed or create indexes.
'use strict';
const { MongoClient } = require('mongoose').mongo;
const env = require('../src/config/env');

async function migrateReaderRoles(db, apply = false) {
  const users = db.collection('users');
  const documents = db.collection('digitaldocuments');
  const legacyRoles = ['STUDENT', 'LECTURER'];
  const filter = { role: { $in: legacyRoles } };
  const oldUsers = await users.countDocuments(filter);
  const oldDocs = await documents.find({
    $or: [{ accessLevel: 'ALLOW_DOWNLOAD' }, { allowedRoles: { $in: legacyRoles } }],
  }).project({ allowedRoles: 1, accessLevel: 1 }).toArray();
  if (apply) {
    for (const doc of oldDocs) {
      const set = {};
      if (doc.accessLevel === 'ALLOW_DOWNLOAD') set.accessLevel = 'STREAM_ONLY';
      if (doc.allowedRoles?.some(role => legacyRoles.includes(role))) {
        set.allowedRoles = [...new Set(doc.allowedRoles.map(role => legacyRoles.includes(role) ? 'READER' : role))];
      }
      const result = await documents.updateOne(
        { _id: doc._id, accessLevel: doc.accessLevel, allowedRoles: doc.allowedRoles ?? null },
        { $set: set }
      );
      if (result.matchedCount !== 1) throw new Error('Document changed during migration. Recheck it before continuing.');
    }
    await users.updateMany(filter, { $set: { role: 'READER' } });
  }
  return { apply, users: oldUsers, documents: oldDocs.length };
}

if (require.main === module) {
  const client = new MongoClient(env.mongoUri);
  (async () => {
    await client.connect();
    const db = client.db();
    const apply = process.argv.includes('--apply');
    console.log(db.databaseName, await migrateReaderRoles(db, apply));
  })().catch(err => { console.error(err.message); process.exitCode = 1; }).finally(() => client.close());
}

module.exports = { migrateReaderRoles };
