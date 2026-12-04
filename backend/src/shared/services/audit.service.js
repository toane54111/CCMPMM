const { AuditLog } = require('../../models');

function extractClientIp(req) {
  if (!req) return '';
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return String(req.ip || req.socket?.remoteAddress || '').trim();
}

/**
 * Fire-and-forget safe audit logger. Never breaks primary business transactions.
 */
async function logAudit({
  actorId = null,
  action,
  targetType,
  targetId = null,
  metadata = {},
  req = null,
} = {}) {
  if (!action || !targetType) return null;
  try {
    return await AuditLog.create({
      actorId: actorId || req?.user?._id || null,
      action: String(action).trim(),
      targetType: String(targetType).trim(),
      targetId: targetId || null,
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
      ipAddress: extractClientIp(req),
    });
  } catch (err) {
    console.warn('[AuditLog] Failed to persist audit entry:', err.message);
    return null;
  }
}

async function listAuditLogs({
  action = '',
  targetType = '',
  targetId = '',
  actorId = '',
  limit = 50,
} = {}) {
  const filter = {};
  if (action) filter.action = action;
  if (targetType) filter.targetType = targetType;
  if (targetId) filter.targetId = targetId;
  if (actorId) filter.actorId = actorId;

  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return AuditLog.find(filter)
    .populate('actorId', 'fullName email studentCode role')
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .lean();
}

module.exports = {
  logAudit,
  listAuditLogs,
};
