const { GoogleGenAI } = require('@google/genai');
const env = require('../../config/env');
const { normalizeText } = require('./vectorSearch.service');

const LOCAL_EMBEDDING_DIM = 256;

const FALLBACK_CHAT_MODELS = [
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
];

let genaiClient = null;
let embedCircuitOpenUntil = 0;
const modelCooldownUntil = new Map();
const unavailableModels = new Set();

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

function getCandidateChatModels(preferredModel = '') {
  const configured = (preferredModel || env.geminiChatModel || '').trim();
  const rawList =
    configured === 'gemini-3.8-flash'
      ? [...FALLBACK_CHAT_MODELS, configured]
      : [configured, ...FALLBACK_CHAT_MODELS];

  const now = Date.now();
  const unique = [];
  const seen = new Set();
  for (const m of rawList) {
    if (!m || seen.has(m) || unavailableModels.has(m)) continue;
    seen.add(m);
    const cooldownEnd = modelCooldownUntil.get(m) || 0;
    if (now >= cooldownEnd) {
      unique.push(m);
    }
  }

  // If all models are temporarily in cooldown, still allow trying the fastest lite model
  if (unique.length === 0) {
    for (const m of FALLBACK_CHAT_MODELS) {
      if (!unavailableModels.has(m)) {
        unique.push(m);
        break;
      }
    }
  }
  return unique;
}

function markModelFailure(modelName, errMessage = '') {
  const msg = String(errMessage || '');
  if (msg.includes('"code":404') || /no longer available|not found/i.test(msg)) {
    unavailableModels.add(modelName);
    return;
  }
  if (msg.includes('"code":429') || /exceeded your current quota/i.test(msg)) {
    modelCooldownUntil.set(modelName, Date.now() + 5 * 60 * 1000);
    return;
  }
  const cooldownMs = Math.max(15000, Math.min(env.aiCircuitCooldownMs || 60000, 60000));
  modelCooldownUntil.set(modelName, Date.now() + cooldownMs);
}

function withTimeout(promise, ms, label = 'Gemini request') {
  const timeoutMs = Math.max(1000, Number(ms) || 20000);
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timeout sau ${timeoutMs}ms`)), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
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
        const tri = word.slice(i + 0, i + 3);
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

/**
 * Embed text with Gemini (`gemini-embedding-001`) or deterministic local fallback.
 */
async function embedText(text = '') {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    return new Array(LOCAL_EMBEDDING_DIM).fill(0);
  }

  if (env.aiEmbedMode !== 'gemini') {
    return buildDeterministicEmbedding(cleanText);
  }

  const client = getGenAIClient();
  if (client && Date.now() >= embedCircuitOpenUntil) {
    try {
      const response = await withTimeout(
        client.models.embedContent({
          model: env.geminiEmbedModel,
          contents: cleanText,
        }),
        env.aiTimeoutMs,
        'Gemini embedContent'
      );
      const values =
        response?.embeddings?.[0]?.values ||
        response?.embedding?.values ||
        null;
      if (Array.isArray(values) && values.length > 0) {
        embedCircuitOpenUntil = 0;
        return values;
      }
    } catch (err) {
      embedCircuitOpenUntil = Date.now() + 60000;
      if (env.aiFallbackMode === 'off') {
        throw err;
      }
      console.warn('[aiProvider] Gemini embedContent failed, using local fallback:', err.message);
    }
  }

  if (env.aiFallbackMode === 'off' && !isGeminiConfigured()) {
    throw new Error('GEMINI_API_KEY is missing and AI_FALLBACK_MODE=off');
  }

  return buildDeterministicEmbedding(cleanText);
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

/**
 * Generate structured JSON via Gemini with automatic multi-model failover before local fallback.
 */
async function generateStructuredJson({
  systemPrompt = '',
  userPrompt = '',
  schema = undefined,
  fallbackFn = null,
  preferredModel = '',
  timeoutMs = 0,
} = {}) {
  const client = getGenAIClient();
  const effectiveTimeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : env.aiTimeoutMs;

  if (client) {
    const modelsToTry = getCandidateChatModels(preferredModel);
    let lastError = null;

    for (const modelName of modelsToTry) {
      try {
        const config = {
          responseMimeType: 'application/json',
        };
        if (systemPrompt) {
          config.systemInstruction = systemPrompt;
        }
        if (schema) {
          config.responseSchema = schema;
        }

        const response = await withTimeout(
          client.models.generateContent({
            model: modelName,
            contents: userPrompt,
            config,
          }),
          effectiveTimeout,
          `Gemini (${modelName})`
        );

        const rawText =
          typeof response?.text === 'function'
            ? response.text()
            : response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '';

        const cleaned = stripJsonCodeFences(rawText);
        if (cleaned) {
          const parsed = JSON.parse(cleaned);
          modelCooldownUntil.delete(modelName);
          if (parsed && typeof parsed === 'object') {
            Object.defineProperty(parsed, '_aiModel', {
              value: modelName,
              enumerable: false,
              configurable: true,
            });
          }
          return parsed;
        }
        throw new Error(`Gemini (${modelName}) trả về nội dung rỗng`);
      } catch (err) {
        lastError = err;
        markModelFailure(modelName, err?.message);
        console.warn(`[aiProvider] Model ${modelName} lỗi, thử model kế tiếp:`, err?.message?.slice(0, 140));
      }
    }

    if (env.aiFallbackMode === 'off' && lastError) {
      throw lastError;
    }
  }

  if (env.aiFallbackMode === 'off' && !isGeminiConfigured()) {
    throw new Error('GEMINI_API_KEY is missing and AI_FALLBACK_MODE=off');
  }

  if (typeof fallbackFn === 'function') {
    return fallbackFn({ systemPrompt, userPrompt, schema });
  }

  return buildHeuristicFallbackJson(userPrompt);
}

module.exports = {
  isGeminiConfigured,
  buildDeterministicEmbedding,
  embedText,
  generateStructuredJson,
};
