const { GoogleGenAI } = require('@google/genai');
const env = require('../../config/env');
const { normalizeText } = require('./vectorSearch.service');

const LOCAL_EMBEDDING_DIM = 256;

let genaiClient = null;
let geminiCircuitOpenUntil = 0;
let geminiCircuitLogged = false;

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

function isGeminiCircuitOpen() {
  return Date.now() < geminiCircuitOpenUntil;
}

function openGeminiCircuit(reason) {
  geminiCircuitOpenUntil = Date.now() + Math.max(1000, env.aiCircuitCooldownMs || 120000);
  if (!geminiCircuitLogged) {
    geminiCircuitLogged = true;
    console.warn(
      `[aiProvider] Gemini tạm ngưng ${Math.round((env.aiCircuitCooldownMs || 120000) / 1000)}s do lỗi: ${reason}`
    );
  }
}

function closeGeminiCircuit() {
  geminiCircuitOpenUntil = 0;
  geminiCircuitLogged = false;
}

function withTimeout(promise, ms, label = 'Gemini request') {
  const timeoutMs = Math.max(1000, Number(ms) || 8000);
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

/**
 * Embed text with Gemini (`gemini-embedding-001`) or deterministic local fallback.
 */
async function embedText(text = '') {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    return new Array(LOCAL_EMBEDDING_DIM).fill(0);
  }

  // Default: deterministic local embeddings keep vector dimensions consistent across
  // ingestion and queries (no 256-dim vs Gemini-dim mismatch when falling back).
  if (env.aiEmbedMode !== 'gemini') {
    return buildDeterministicEmbedding(cleanText);
  }

  const client = getGenAIClient();
  if (client && !isGeminiCircuitOpen()) {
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
        closeGeminiCircuit();
        return values;
      }
    } catch (err) {
      openGeminiCircuit(err.message);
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
 * Generate structured JSON via Gemini (`gemini-2.5-flash`) with deterministic fallback.
 */
async function generateStructuredJson({
  systemPrompt = '',
  userPrompt = '',
  schema = undefined,
  fallbackFn = null,
} = {}) {
  const client = getGenAIClient();

  if (client && !isGeminiCircuitOpen()) {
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
          model: env.geminiChatModel,
          contents: userPrompt,
          config,
        }),
        env.aiTimeoutMs,
        'Gemini generateContent'
      );

      const rawText =
        typeof response?.text === 'function'
          ? response.text()
          : response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '';

      const cleaned = stripJsonCodeFences(rawText);
      if (cleaned) {
        const parsed = JSON.parse(cleaned);
        closeGeminiCircuit();
        return parsed;
      }
      throw new Error('Gemini trả về nội dung rỗng');
    } catch (err) {
      openGeminiCircuit(err.message);
      if (env.aiFallbackMode === 'off') {
        throw err;
      }
      console.warn('[aiProvider] Gemini generateContent failed, using local fallback:', err.message);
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
