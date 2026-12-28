const { GoogleGenAI } = require('@google/genai');
const env = require('../../config/env');
const { normalizeText } = require('./vectorSearch.service');

const LOCAL_EMBEDDING_DIM = 256;
const LOCAL_EMBEDDING_MODEL = 'local-trigram-256';
const LOCAL_CHAT_MODEL = 'local-deterministic-extractive';

let genaiClient = null;

function isGeminiConfigured() {
  return Boolean(env.geminiApiKey && env.geminiApiKey.length > 0);
}

function getGenAIClient() {
  if (!isGeminiConfigured()) return null;
  if (!genaiClient) {
    genaiClient = new GoogleGenAI({ apiKey: env.geminiApiKey });
  }
  return genaiClient;
}

function hashStringToIndex(str, dim = LOCAL_EMBEDDING_DIM) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % dim;
}

/**
 * Deterministic local embedding using normalized word unigrams + character 3-grams.
 * Produces an L2-normalized 256-dim vector so Cosine Similarity works offline.
 */
function buildDeterministicEmbedding(text = '') {
  const vec = new Array(LOCAL_EMBEDDING_DIM).fill(0);
  const norm = normalizeText(text);
  if (!norm) {
    return vec;
  }

  const words = norm.split(' ').filter(Boolean);
  for (const word of words) {
    const idx = hashStringToIndex(`w:${word}`);
    vec[idx] += 2.0;

    if (word.length >= 3) {
      for (let i = 0; i <= word.length - 3; i += 1) {
        const tri = word.slice(i, i + 3);
        const triIdx = hashStringToIndex(`g:${tri}`);
        vec[triIdx] += 1.0;
      }
    }
  }

  let sqSum = 0;
  for (let i = 0; i < vec.length; i += 1) {
    sqSum += vec[i] * vec[i];
  }
  const mag = Math.sqrt(sqSum);
  if (mag > 0) {
    for (let i = 0; i < vec.length; i += 1) {
      vec[i] = Number((vec[i] / mag).toFixed(6));
    }
  }
  return vec;
}

const DEFAULT_CHAT_TOTAL_TIMEOUT_MS = 22000;
const DEFAULT_CHAT_ATTEMPT_TIMEOUT_MS = 11000;
const DEFAULT_EMBED_TOTAL_TIMEOUT_MS = 15000;
const DEFAULT_EMBED_ATTEMPT_TIMEOUT_MS = 8000;
const QUOTA_COOLDOWN_MS = 15000;

let geminiQuotaCooldownUntil = 0;
const modelCooldownUntil = new Map();
const unavailableModels = new Set();

// Explicit local mode never submits text for embedding. In auto mode, query
// existing local indexes with the same encoder that was used at ingestion.
function useGeminiEmbedding(storedDimension = 0) {
  return env.aiEmbedMode !== 'local' && storedDimension !== LOCAL_EMBEDDING_DIM && isGeminiConfigured();
}

function isQuotaExhaustedError(err) {
  const msg = String(err?.message || err || '');
  const status = Number(err?.status || err?.code || 0);
  return status === 429 || /"code"\s*:\s*429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
}

function isRetryableTransientError(err) {
  const msg = String(err?.message || err || '');
  const status = Number(err?.status || err?.code || 0);
  return (
    status === 429 ||
    status === 500 ||
    status === 503 ||
    /"code"\s*:\s*(429|500|503)\b/.test(msg) ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|timed?\s*out/i.test(msg)
  );
}

function withPromiseTimeout(start, timeoutMs, label = 'GEMINI_TIMEOUT') {
  const controller = new AbortController();
  const ms = Math.max(500, Number(timeoutMs) || 10000);
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} (${ms}ms)`);
      err.code = 'ETIMEDOUT';
      reject(err);
      controller.abort();
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  const request = Promise.resolve().then(() => start(controller.signal));
  return Promise.race([request, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function isQuotaCoolingDown() {
  return env.nodeEnv !== 'test' && Date.now() < geminiQuotaCooldownUntil;
}

/**
 * Embed text with Gemini (`gemini-embedding-001`) or deterministic local fallback, returning provider metadata.
 * Includes single transient 503/500 retry and bounded timeout (G5/G6).
 */
async function embedTextWithMeta(text = '', {
  totalTimeoutMs = DEFAULT_EMBED_TOTAL_TIMEOUT_MS,
  storedDimension = 0,
  deadlineMs: requestDeadline = Infinity,
} = {}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    return {
      vector: new Array(LOCAL_EMBEDDING_DIM).fill(0),
      provider: 'local',
      model: LOCAL_EMBEDDING_MODEL,
      dimensions: LOCAL_EMBEDDING_DIM,
      usedFallback: false,
      attemptedModels: [],
      primaryModelSucceeded: true,
    };
  }

  const client = useGeminiEmbedding(storedDimension) ? getGenAIClient() : null;
  let usedFallback = false;
  let fallbackReason = '';
  const attemptedModels = [];

  if (client) {
    if (isQuotaCoolingDown()) {
      usedFallback = true;
      fallbackReason = 'GEMINI_QUOTA_COOLDOWN';
    } else {
      const deadlineMs = Math.min(requestDeadline, Date.now() + Math.max(1500, Number(totalTimeoutMs) || DEFAULT_EMBED_TOTAL_TIMEOUT_MS));
      const maxAttempts = 2;
      let lastErr = null;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const remainingMs = deadlineMs - Date.now();
        if (remainingMs < 500) {
          lastErr = new Error('GEMINI_EMBED_TIMEOUT_BUDGET_EXCEEDED');
          break;
        }
        attemptedModels.push(env.geminiEmbedModel);
        try {
          const response = await withPromiseTimeout(
            (abortSignal) => client.models.embedContent({
              model: env.geminiEmbedModel,
              contents: cleanText,
              config: { abortSignal },
            }),
            Math.min(DEFAULT_EMBED_ATTEMPT_TIMEOUT_MS, remainingMs),
            'GEMINI_EMBED_TIMEOUT'
          );
          const values =
            response?.embeddings?.[0]?.values ||
            response?.embedding?.values ||
            null;
          if (Array.isArray(values) && values.length > 0) {
            return {
              vector: values,
              provider: 'gemini',
              model: env.geminiEmbedModel,
              dimensions: values.length,
              usedFallback: false,
              fallbackReason: '',
              attemptedModels,
              primaryModelSucceeded: true,
            };
          }
          lastErr = new Error('EMPTY_EMBEDDING_RESPONSE');
          break;
        } catch (err) {
          lastErr = err;
          if (isQuotaExhaustedError(err) && env.nodeEnv !== 'test') {
            geminiQuotaCooldownUntil = Date.now() + QUOTA_COOLDOWN_MS;
            break;
          }
          if (!isRetryableTransientError(err) || attempt === maxAttempts - 1) {
            break;
          }
          const sleepMs = Math.min(250, Math.max(0, deadlineMs - Date.now() - 500));
          if (sleepMs > 0) await sleep(sleepMs);
        }
      }

      if (lastErr) {
        if (env.aiFallbackMode === 'off') {
          throw lastErr;
        }
        usedFallback = true;
        fallbackReason = isQuotaExhaustedError(lastErr) ? 'GEMINI_EMBED_QUOTA' : 'GEMINI_EMBED_ERROR';
        console.warn('[aiProvider] Embedding fallback:', fallbackReason);
      }
    }
  }

  if (env.aiFallbackMode === 'off' && env.aiEmbedMode !== 'local' && !isGeminiConfigured()) {
    throw new Error('GEMINI_API_KEY is missing and AI_FALLBACK_MODE=off');
  }

  const vector = buildDeterministicEmbedding(cleanText);
  return {
    vector,
    provider: 'local',
    model: LOCAL_EMBEDDING_MODEL,
    dimensions: vector.length,
    usedFallback,
    fallbackReason,
    attemptedModels,
    primaryModelSucceeded: false,
  };
}

/**
 * Embed text with Gemini (`gemini-embedding-001`) or deterministic local fallback.
 */
async function embedText(text = '', options = {}) {
  const res = await embedTextWithMeta(text, options);
  return res.vector;
}

function stripJsonCodeFences(raw = '') {
  const trimmed = String(raw || '').trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function buildHeuristicFallbackJson(userPrompt = '') {
  const snippet = String(userPrompt).replace(/\s+/g, ' ').trim().slice(0, 300);
  return {
    fallback: true,
    summary: snippet || 'Phân tích tự động ở chế độ dự phòng cục bộ.',
  };
}

function isRetryableOrDeprecatedGeminiError(err) {
  const msg = String(err?.message || err || '');
  const status = Number(err?.status || err?.code || 0);
  return (
    status === 404 ||
    status === 429 ||
    status === 500 ||
    status === 503 ||
    /"code"\s*:\s*(404|429|500|503)\b/.test(msg) ||
    /GEMINI_CHAT_TIMEOUT|UNAVAILABLE|NOT_FOUND|RESOURCE_EXHAUSTED|high demand|overloaded|no longer available|timed?\s*out/i.test(msg)
  );
}

function getCandidateChatModels(preferredModel) {
  const models = [
    preferredModel, env.geminiChatModel, 'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview',
  ];
  const now = Date.now();
  return [...new Set(models.filter(Boolean))].filter((model) =>
    !unavailableModels.has(model) && (modelCooldownUntil.get(model) || 0) <= now
  );
}

function markModelFailure(model, err) {
  if (env.nodeEnv === 'test') return;
  const message = String(err?.message || '');
  if (Number(err?.status || err?.code) === 404 || /NOT_FOUND|no longer available/i.test(message)) {
    unavailableModels.add(model);
    return;
  }
  const delay = isQuotaExhaustedError(err)
    ? 300000
    : Math.max(15000, Math.min(env.aiCircuitCooldownMs || 60000, 60000));
  modelCooldownUntil.set(model, Date.now() + delay);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Generate structured JSON via Gemini with bounded timeout budget, transient 503/404 model failover,
 * quota cooldown (non-test), honest attempt attribution, and deterministic local fallback (G6).
 */
async function generateStructuredJsonWithMeta({
  systemPrompt = '',
  userPrompt = '',
  schema = undefined,
  fallbackFn = null,
  preferredModel = '',
  timeoutMs = 0,
  totalTimeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : (env.aiTimeoutMs || DEFAULT_CHAT_TOTAL_TIMEOUT_MS),
  deadlineMs: requestDeadline = Infinity,
} = {}) {
  const client = getGenAIClient();
  let usedFallback = false;
  let fallbackReason = '';
  const attemptedModels = [];
  const primaryModel = preferredModel || env.geminiChatModel;

  if (client) {
    const candidates = getCandidateChatModels(primaryModel);
    if (!candidates.length) {
      if (env.aiFallbackMode === 'off') throw new Error('GEMINI_MODELS_COOLING_DOWN');
      usedFallback = true;
      fallbackReason = 'GEMINI_MODELS_COOLING_DOWN';
    } else {
      const config = {
        responseMimeType: 'application/json',
      };
      if (systemPrompt) {
        config.systemInstruction = systemPrompt;
      }
      if (schema) {
        config.responseSchema = schema;
      }

      const deadlineMs = Math.min(requestDeadline, Date.now() + Math.max(2000, Number(totalTimeoutMs) || DEFAULT_CHAT_TOTAL_TIMEOUT_MS));
      let lastErr = null;

      for (let idx = 0; idx < candidates.length; idx += 1) {
        const remainingMs = deadlineMs - Date.now();
        if (remainingMs < 750) {
          lastErr = lastErr || new Error('GEMINI_CHAT_TIMEOUT_BUDGET_EXCEEDED');
          break;
        }
        const candidateModel = candidates[idx];
        attemptedModels.push(candidateModel);
        try {
          const response = await withPromiseTimeout(
            (abortSignal) => client.models.generateContent({
              model: candidateModel,
              contents: userPrompt,
              config: { ...config, abortSignal },
            }),
            Math.min(DEFAULT_CHAT_ATTEMPT_TIMEOUT_MS, remainingMs),
            'GEMINI_CHAT_TIMEOUT'
          );

          const rawText =
            typeof response?.text === 'function'
              ? response.text()
              : response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '';

          const cleaned = stripJsonCodeFences(rawText);
          if (cleaned) {
            return {
              data: JSON.parse(cleaned),
              provider: 'gemini',
              model: candidateModel,
              primaryModel,
              primaryModelSucceeded: candidateModel === primaryModel,
              failoverUsed: candidateModel !== primaryModel,
              attemptedModels,
              usedFallback: false,
              fallbackReason: '',
            };
          }
          lastErr = new Error('EMPTY_MODEL_RESPONSE');
          markModelFailure(candidateModel, lastErr);
        } catch (err) {
          lastErr = err;
          if (!isRetryableOrDeprecatedGeminiError(err) && !(err instanceof SyntaxError)) break;
          markModelFailure(candidateModel, err);
          if (idx === candidates.length - 1) break;
          const waitMs = Math.min(300, Math.max(0, deadlineMs - Date.now() - 750));
          if (waitMs > 0) await sleep(waitMs);
        }
      }

      if (lastErr) {
        if (env.aiFallbackMode === 'off') {
          throw lastErr;
        }
        usedFallback = true;
        fallbackReason = isQuotaExhaustedError(lastErr) ? 'GEMINI_QUOTA' : 'GEMINI_ERROR';
        console.warn('[aiProvider] Chat fallback:', fallbackReason);
      }
    }
  }

  if (env.aiFallbackMode === 'off' && !isGeminiConfigured()) {
    throw new Error('GEMINI_API_KEY is missing and AI_FALLBACK_MODE=off');
  }

  const data =
    typeof fallbackFn === 'function'
      ? await fallbackFn({ systemPrompt, userPrompt, schema })
      : buildHeuristicFallbackJson(userPrompt);

  return {
    data,
    provider: 'local',
    model: LOCAL_CHAT_MODEL,
    primaryModel,
    primaryModelSucceeded: false,
    failoverUsed: false,
    attemptedModels,
    usedFallback,
    fallbackReason,
  };
}

/**
 * Generate structured JSON via Gemini with deterministic fallback.
 */
async function generateStructuredJson(options = {}) {
  const res = await generateStructuredJsonWithMeta(options);
  if (res.provider === 'gemini' && res.data && typeof res.data === 'object') {
    Object.defineProperty(res.data, '_aiModel', { value: res.model, configurable: true });
  }
  return res.data;
}

module.exports = {
  LOCAL_EMBEDDING_DIM,
  LOCAL_EMBEDDING_MODEL,
  LOCAL_CHAT_MODEL,
  isGeminiConfigured,
  useGeminiEmbedding,
  buildDeterministicEmbedding,
  embedText,
  embedTextWithMeta,
  generateStructuredJson,
  generateStructuredJsonWithMeta,
};
