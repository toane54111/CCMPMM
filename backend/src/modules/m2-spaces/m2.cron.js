const cron = require('node-cron');
const mongoose = require('mongoose');
const m2Service = require('./m2.service');

let cronTask = null;
let isSweeping = false;

async function executeSweepTick() {
  if (isSweeping) return;
  if (mongoose.connection.readyState !== 1) return;

  isSweeping = true;
  try {
    const result = await m2Service.runNoShowSweep();
    if (result.noShowCount > 0 || result.autoCancelledCount > 0) {
      console.log(
        `[M2-Spaces Cron] Sweep processed: noShow=${result.noShowCount}, autoCancelled=${result.autoCancelledCount}`
      );
    }
  } catch (err) {
    console.error('[M2-Spaces Cron] Error during no-show sweep:', err);
  } finally {
    isSweeping = false;
  }
}

function registerCronJobs() {
  if (cronTask) {
    return cronTask;
  }

  cronTask = cron.schedule('* * * * *', () => {
    executeSweepTick();
  });

  console.log('[M2-Spaces] Registered 1-minute No-Show & Group-Capacity sweep cronjob');
  return cronTask;
}

module.exports = {
  registerCronJobs,
  executeSweepTick,
};
