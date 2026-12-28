/**
 * Strip Vietnamese diacritics and normalize text for accent-insensitive keyword matching.
 */
function normalizeText(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(str = '') {
  const norm = normalizeText(str);
  if (!norm) return [];
  return norm.split(' ').filter((t) => t.length >= 2);
}

/**
 * Compute cosine similarity between two numeric vectors. Returns 0 on empty/mismatched vectors.
 */
function cosineSimilarity(a = [], b = []) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = Number(a[i]) || 0;
    const vb = Number(b[i]) || 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }

  if (normA === 0 || normB === 0) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function computeKeywordScore(queryText, itemText) {
  const normQuery = normalizeText(queryText);
  const normItem = normalizeText(itemText);
  if (!normQuery || !normItem) return 0;

  const queryTokens = Array.from(new Set(tokenize(normQuery)));
  if (queryTokens.length === 0) return 0;

  const itemTokens = tokenize(normItem);
  const freqMap = new Map();
  for (const tok of itemTokens) {
    freqMap.set(tok, (freqMap.get(tok) || 0) + 1);
  }

  let matchedCount = 0;
  let tfScore = 0;
  for (const qt of queryTokens) {
    const tf = freqMap.get(qt) || 0;
    if (tf > 0) {
      matchedCount += 1;
      tfScore += (tf * 2.2) / (tf + 1.2);
    }
  }

  const coverage = matchedCount / queryTokens.length;
  const phraseBonus = normItem.includes(normQuery) ? 1.5 : 0;
  return coverage * 2 + tfScore / queryTokens.length + phraseBonus;
}

/**
 * Check whether queryEmbedding has compatible dimensions with stored item embeddings.
 */
function checkVectorCompatibility(queryEmbedding = [], items = [], getEmbedding = (item) => item?.embedding || []) {
  const qDim = Array.isArray(queryEmbedding) ? queryEmbedding.length : 0;
  if (qDim === 0 || !Array.isArray(items) || items.length === 0) {
    return { compatible: true, queryDim: qDim, mismatchedCount: 0, storedDims: [] };
  }
  const storedDims = new Set();
  let mismatchedCount = 0;
  for (const item of items) {
    const emb = getEmbedding(item) || [];
    if (Array.isArray(emb) && emb.length > 0) {
      storedDims.add(emb.length);
      if (emb.length !== qDim) {
        mismatchedCount += 1;
      }
    }
  }
  return {
    compatible: mismatchedCount === 0,
    queryDim: qDim,
    mismatchedCount,
    storedDims: Array.from(storedDims),
  };
}

/**
 * Hybrid rank items combining Cosine Vector Similarity and Vietnamese-normalized Keyword BM25 via RRF.
 * Automatically falls back to keyword-only ranking if stored embeddings have mismatched dimensions.
 */
function hybridRankItems({
  queryText = '',
  queryEmbedding = [],
  items = [],
  getText = (item) => item?.text || item?.title || '',
  getEmbedding = (item) => item?.embedding || [],
  topK = 8,
} = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  const compat = checkVectorCompatibility(queryEmbedding, items, getEmbedding);
  const useVector = compat.compatible && compat.queryDim > 0;

  const scored = items.map((item, idx) => {
    const text = getText(item) || '';
    const emb = getEmbedding(item) || [];
    const cosineScore = useVector ? cosineSimilarity(queryEmbedding, emb) : 0;
    const keywordScore = computeKeywordScore(queryText, text);
    return {
      item,
      idx,
      cosineScore,
      keywordScore,
      vectorIncompatible: !compat.compatible,
    };
  });

  const byCosine = [...scored].sort((a, b) => b.cosineScore - a.cosineScore);
  const byKeyword = [...scored].sort((a, b) => b.keywordScore - a.keywordScore);

  const cosineRankMap = new Map();
  byCosine.forEach((entry, rank) => {
    cosineRankMap.set(entry.idx, rank + 1);
  });

  const keywordRankMap = new Map();
  byKeyword.forEach((entry, rank) => {
    keywordRankMap.set(entry.idx, rank + 1);
  });

  const k = 60;
  const ranked = scored.map((entry) => {
    const cRank = cosineRankMap.get(entry.idx);
    const kRank = keywordRankMap.get(entry.idx);
    const rrfVector = useVector && entry.cosineScore > 0 ? 1 / (k + cRank) : 0;
    const rrfKeyword = entry.keywordScore > 0 ? 1 / (k + kRank) : 0;
    const score = rrfVector + rrfKeyword + entry.cosineScore * 0.05 + entry.keywordScore * 0.02;

    return {
      item: entry.item,
      score,
      cosineScore: entry.cosineScore,
      keywordScore: entry.keywordScore,
      vectorIncompatible: entry.vectorIncompatible,
    };
  });

  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, Math.max(1, Number(topK) || 8));
}

module.exports = {
  normalizeText,
  tokenize,
  cosineSimilarity,
  computeKeywordScore,
  checkVectorCompatibility,
  hybridRankItems,
  hybridRankChunks: hybridRankItems,
};
