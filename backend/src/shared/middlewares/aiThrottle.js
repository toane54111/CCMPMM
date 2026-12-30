const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { AppError } = require('../utils/apiResponse');

// Short-lived burst protection shared by tabs, documents and AI tools in this
// server process. No daily balance. Keep no question text or document contents.
const WINDOW_MS = 10000;
const DUPLICATE_MS = 2000;
const MAX_STARTS = 8;

function throttleAi(req, res, next) {
  const windows = req.app.locals.aiWindows ??= new Map();
  const key = String(req.user._id);
  const now = performance.now();
  const state = windows.get(key) || { starts: [], running: false };
  state.starts = state.starts.filter(t => now - t < WINDOW_MS);
  const reject = (time, code, msg) => {
    const seconds = Math.max(1, Math.ceil(time / 1000));
    res.set('Retry-After', String(seconds));
    next(new AppError(msg, 429, code, { retryAfter: seconds }));
  };
  if (state.running) return reject(1000, 'AI_BUSY', 'AI đang xử lý yêu cầu trước. Vui lòng đợi kết quả.');
  // Syllabus matching can legitimately repeat when catalog availability changes.
  const fingerprint = !req.path.startsWith('/ai-reader/') ? null : createHash('sha256')
    .update(req.path + JSON.stringify(req.body)).digest('hex');
  if (fingerprint && fingerprint === state.last && now - state.finished < DUPLICATE_MS) {
    return reject(DUPLICATE_MS - (now - state.finished), 'AI_DUPLICATE', 'Yêu cầu này vừa được xử lý. Vui lòng đợi 2 giây.');
  }
  if (state.starts.length >= MAX_STARTS) {
    return reject(WINDOW_MS - (now - state.starts[0]), 'AI_TOO_FAST', 'Bạn gửi yêu cầu AI quá nhanh. Hãy thử lại sau vài giây.');
  }
  clearTimeout(state.timer);
  windows.set(key, state);
  state.running = true;
  function release() {
    res.off('finish', release);
    res.off('close', release);
    state.running = false;
    if (res.statusCode < 400 || res.statusCode >= 500) state.starts.push(now);
    if (res.statusCode < 400 && res.writableFinished) {
      state.finished = performance.now();
      state.last = fingerprint;
    }
    state.timer = setTimeout(() => windows.delete(key), WINDOW_MS);
    state.timer.unref();
  }
  res.once('finish', release);
  res.once('close', release);
  next();
}

module.exports = { throttleAi };
