// Run independently with node backend/review/check-ai-guards.cjs.
// No MongoDB, real API key, network or project data required.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
Object.assign(process.env, {
  NODE_ENV: 'test', GEMINI_API_KEY: 'offline-stub', AI_FALLBACK_MODE: 'auto',
  AI_EMBED_MODE: 'auto', AI_TIMEOUT_MS: '22000',
});

// Inject the SDK before loading the provider. Keep the actual timeout, retry,
// citation verification, summary cache policy and flashcard selection code.
const sdk = require.resolve('@google/genai');
const original = require(sdk);
const models = {
  embedContent: async () => ({ embeddings: [{ values: [1, 0] }] }),
};
require.cache[sdk].exports = { GoogleGenAI: class { constructor() { this.models = models; } } };
const reader = require('../src/modules/m4-rag-ai/rag.service');
require.cache[sdk].exports = original;
const { DigitalDocument, DocumentChunk, AiChapterCache } = require('../src/models');

const student = { user: { _id: 'fixture-reader', role: 'READER' }, docId: 'sample' };
// Synthetic documents have no MongoDB backing. Give the fixture reader a valid checkout.
test.beforeEach(t => t.mock.method(require('../src/models').DigitalLoan, 'findOne', () => ({
  lean: async () => ({ borrowedAt: new Date(Date.now()-1000), expiresAt: new Date(Date.now()+60000) }),
})));
const chapter = { chapterIndex: 1, title: 'Computer systems', pdfPageStart: 1, pdfPageEnd: 1 };
function fixture(t, content) {
  const doc = { _id: student.docId, title: 'Sample', ingestionStatus: 'READY', chapters: [chapter] };
  const chunk = { ...chapter, content, embedding: [1, 0], _id: 'page' };
  t.mock.method(DigitalDocument, 'findById', () => ({ select: () => ({ lean: async () => doc }) }));
  t.mock.method(DocumentChunk, 'find', () => ({ sort: () => ({ lean: async () => [chunk] }) }));
}

test('F1/F2/F3 — keep valid cards from a batch containing a swapped price', async (t) => {
  const fact = 'The desktop CPU does not support overclocking in this lab.';
  fixture(t, ['The desktop CPU in the lab costs 250 USD per unit.',
    'The dedicated GPU in the lab costs 800 USD per unit.', fact].join('\n'));
  const cards = [
    { front: 'CPU có giá bao nhiêu?', back: 'CPU có giá 800 USD.' },
    { front: 'CPU có giá bao nhiêu?', back: 'CPU có giá 250 USD.' },
    { front: 'What does the desktop CPU not support in this lab?', back: fact },
  ].map(card => ({ ...card, pdfPageNumber: 1 }));
  models.generateContent = async () => ({ text: JSON.stringify({ cards }) });
  const deck = await reader.generateFlashcards({ ...student, count: 2 });
  assert.deepEqual(deck.cards.map(card => card.back), [cards[1].back, fact]);
  assert.equal(deck.usedFallback, false);
});

test('S3 — replace stale cache and swapped definition, keep the verified SJF definition', async (t) => {
  const good = 'SJF ưu tiên tiến trình có thời gian CPU burst ngắn nhất.';
  const bad = good.replace('SJF', 'Round-Robin');
  fixture(t, [
    'Shortest Job First (SJF): Ưu tiên tiến trình có thời gian CPU burst ngắn nhất.',
    'Round-Robin (RR): Mỗi tiến trình nhận một lượng thời gian cố định gọi là time quantum.',
  ].join('\n'));
  let cache = { verificationVersion: 2, overview: bad };
  t.mock.method(AiChapterCache, 'findOne', (filter) => ({
    lean: async () => filter.verificationVersion === cache.verificationVersion ? cache : null,
  }));
  t.mock.method(AiChapterCache, 'findOneAndUpdate', (_, update) => ({
    lean: async () => (cache = update.$set),
  }));
  models.generateContent = async () => ({ text: JSON.stringify({
    overview: bad,
    keyPoints: [good, bad].map(point => ({ point, pdfPageNumber: 1 })),
    keyTerms: ['SJF', 'Round-Robin'].map(term => ({
      term, definition: 'Ưu tiên tiến trình có thời gian CPU burst ngắn nhất.', pdfPageNumber: 1,
    })),
  }) });
  for (const [expectedCache, force] of [[false, false], [true, false], [false, true]]) {
    const result = await reader.summarizeChapter({ ...student, chapterIndex: 1, force });
    assert.equal(result.fromCache, expectedCache);
    assert.ok(result.keyPoints.some(entry => entry.point === good));
    assert.ok(result.keyTerms.some(entry => entry.term === 'SJF'));
    assert.ok(!result.keyTerms.some(entry => entry.term === 'Round-Robin' && entry.definition.includes('CPU burst')));
    assert.ok(!JSON.stringify(result).includes(bad));
  }
});

for (const slow of [false, true]) {
  test(slow ? 'G6 — share one deadline across failed validation and model retries' :
    'G6 — accept verified output after a transient 503', async (t) => {
    const text = 'Belady Anomaly occurs when FIFO page replacement incurs more faults with more page frames.';
    fixture(t, text);
    const now = Date.now;
    let elapsed = 0;
    let calls = 0;
    let cancelled = false;
    t.mock.method(Date, 'now', () => now() + elapsed);
    models.generateContent = async ({ config }) => {
      calls++;
      // Simulate 3 calls of 8 s each. Use a real timer to exercise the remaining budget.
      if (slow && calls <= 3) elapsed += 8000;
      if (calls % 2) throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
      if (slow && calls === 4) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 3500);
          config.abortSignal.addEventListener('abort', () => {
            clearTimeout(timer);
            cancelled = true;
            reject(new Error('Cancelled'));
          }, { once: true });
        });
      }
      return { text: JSON.stringify({
        isAnsweredInBook: true, answerMarkdown: text, suggestedFollowUps: [],
        citations: [{ quoteSnippet: text, pdfPageNumber: slow ? 999 : 1 }],
      }) };
    };
    const start = Date.now();
    const result = await reader.askDocumentQuestion({ ...student, question: 'What is Belady Anomaly?' });
    assert.ok(Date.now() - start < 29000);
    assert.equal(result.isAnsweredInBook, true);
    assert.deepEqual(result.citations.map(c => c.pdfPageNumber), [1]);
    assert.equal(result.aiSource, slow ? 'local' : 'gemini');
    assert.equal(result.usedFallback, slow);
    if (slow) assert.ok(calls <= 3 || cancelled);
  });
}

const provider = require('../src/shared/services/aiProvider.service');
const cpu = 'The desktop CPU in the lab costs 250 USD per unit.';
const gpu = 'The dedicated GPU in the lab costs 800 USD per unit.';
const limit = 'The desktop CPU does not support overclocking in this lab.';
for (const [name, question, answerMarkdown, evidence] of [
  ['Swapped price', 'CPU có giá bao nhiêu?', 'CPU có giá 800 USD.', [cpu, gpu]],
  ['Reversed negation', 'Does the desktop CPU support overclocking?', 'The desktop CPU supports overclocking.', [limit]],
  ['Fabricated quotation on a real page', 'CPU có giá bao nhiêu?', 'CPU có giá 999 USD.', ['The desktop CPU costs 999 USD.']],
]) {
  test(name + ' cannot pass verification even after retry', async t => {
    fixture(t, [cpu, gpu, limit].join('\n'));
    const fake = t.mock.method(provider, 'generateStructuredJsonWithMeta', async () => ({
      provider: 'gemini', model: 'mock', usedFallback: false,
      data: { isAnsweredInBook: true, answerMarkdown,
        citations: evidence.map(quoteSnippet => ({ pdfPageNumber: 1, quoteSnippet })) },
    }));
    const result = await reader.askDocumentQuestion({ ...student, question });
    assert.equal(fake.mock.callCount(), 2);
    assert.equal(result.isAnsweredInBook, false);
    assert.deepEqual(result.citations, []);
    assert.ok(!result.answerMarkdown.includes(answerMarkdown));
  });
}

test('Local index stays local with a valid chat key, Gemini index uses its own dimensions', async t => {
  const call = t.mock.method(models, 'embedContent', async () => ({
    embeddings: [{ values: Array(3072).fill(0.001) }],
  }));
  const local = await provider.embedTextWithMeta(cpu, { storedDimension: 256 });
  assert.equal(call.mock.callCount(), 0);
  assert.equal(local.provider, 'local');
  assert.equal(local.vector.length, 256);
  const cloud = await provider.embedTextWithMeta(cpu, { storedDimension: 3072 });
  assert.equal(cloud.provider, 'gemini');
  assert.equal(cloud.vector.length, 3072);
  assert.equal(call.mock.callCount(), 1);
});

test('Vietnamese search of an English source uses translated terms and still verifies the quote', async t => {
  const content = 'The scheduler assigns a small time slice to each process in cyclic order.';
  fixture(t, content);
  const requests = [];
  t.mock.method(provider, 'generateStructuredJsonWithMeta', async ({ schema }) => {
    if (schema.properties.englishKeywords) {
      requests.push('translate');
      return { provider: 'gemini', data: { englishKeywords: ['scheduler', 'time slice', 'process'] } };
    }
    requests.push('answer');
    return { provider: 'gemini', model: 'mock', usedFallback: false, data: {
      isAnsweredInBook: true, answerMarkdown: content,
      citations: [{ pdfPageNumber: 1, quoteSnippet: content }],
    }};
  });
  const result = await reader.askDocumentQuestion({ ...student, question: 'Bộ lập lịch cấp thời gian chạy cho tiến trình ra sao?' });
  assert.deepEqual(requests, ['translate','answer']);
  assert.equal(result.isAnsweredInBook, true);
  assert.equal(result.citations[0].quoteSnippet, content);
});

test('A local fallback never replaces the cached chapter summary', async t => {
  fixture(t, 'The desktop CPU in the lab costs 250 USD per unit.');
  const writes = t.mock.method(AiChapterCache, 'findOneAndUpdate', () => {
    throw new Error('Unexpected cache write');
  });
  t.mock.method(provider, 'generateStructuredJsonWithMeta', async ({ fallbackFn }) => ({
    provider: 'local', model: provider.LOCAL_CHAT_MODEL, usedFallback: true, data: fallbackFn(),
  }));
  const summary = await reader.summarizeChapter({ ...student, chapterIndex: 1, force: true });
  assert.equal(summary.aiSource, 'local');
  assert.equal(summary.fromCache, false);
  assert.equal(writes.mock.callCount(), 0);
});

test('Comparison requires evidence of the requested fact and verifies claims independently of quotes', async t => {
  const provider = require('../src/shared/services/aiProvider.service');
  const docs = ['a', 'b'].map(_id => ({ _id, title: 'Cache ' + _id, ingestionStatus: 'READY', chapters: [chapter] }));
  const facts = ['The CPU supports a 32 MB memory cache for frequently accessed data.',
    'The CPU supports a 64 MB memory cache for frequently accessed data.'];
  t.mock.method(DigitalDocument, 'find', () => ({ select: () => ({ lean: async () => docs }) }));
  t.mock.method(DocumentChunk, 'find', ({ documentId }) => ({
    sort: () => ({ lean: async () => [{
      ...chapter, _id: documentId, embedding: [1, 0], content: facts[documentId === 'a' ? 0 : 1],
    }] }),
  }));
  const compare = topic => reader.compareDocuments({ user: student.user, documentIds: ['a', 'b'], topic });
  const data = {
    synthesisMarkdown: facts.join(' '), commonPoints: [], differences: facts,
    documentBreakdown: docs.map((doc, i) => ({
      documentId: doc._id, keyPerspective: facts[i],
      citations: [{ pdfPageNumber: 1, quoteSnippet: facts[i] }],
    })),
  };
  const generator = t.mock.method(provider, 'generateStructuredJsonWithMeta', async () => ({
    provider: 'gemini', model: 'test', usedFallback: false, data,
  }));
  assert.equal((await compare('Giá CPU')).hasSufficientEvidence, false);
  assert.equal(generator.mock.callCount(), 0);
  assert.equal((await compare('CPU memory cache')).aiSource, 'gemini');
  for (const claim of ['CPU có giá 2.000 USD.', 'The CPU supports a 999 MB memory cache.',
    'The CPU does not support a 32 MB memory cache.']) {
    data.synthesisMarkdown = claim;
    const result = await compare('CPU memory cache');
    assert.equal(result.aiSource, 'local', claim);
    assert.ok(!result.synthesisMarkdown.includes(claim));
  }
  data.synthesisMarkdown = facts.join(' ');
  data.documentBreakdown[0].keyPerspective = facts[1];
  assert.equal((await compare('CPU memory cache')).aiSource, 'local');
});

test('[R16] Bind each comparison to the right document and reject unrelated attributes', async t => {
  const docs = ['Alpha', 'Beta'].map(title => ({ _id: title, title, ingestionStatus: 'READY' }));
  const facts = ['The CPU supports a 32 MB memory cache for frequently accessed data.',
    'The CPU supports a 64 MB memory cache for frequently accessed data.'];
  t.mock.method(DigitalDocument, 'find', () => ({ select: () => ({ lean: async () => docs }) }));
  t.mock.method(DocumentChunk, 'find', ({ documentId }) => ({
    sort: () => ({ lean: async () => [{
      ...chapter, _id: documentId, embedding: [1, 0], content: facts[documentId === 'Alpha' ? 0 : 1],
    }] }),
  }));
  const compare = topic => reader.compareDocuments({ user: student.user, documentIds: ['Alpha', 'Beta'], topic });
  const data = { commonPoints: [], documentBreakdown: docs.map((d, i) => ({
    documentId: d._id, keyPerspective: facts[i], distinctPoint: facts[i],
    citations: [{ pdfPageNumber: 1, quoteSnippet: facts[i] }],
  })) };
  const generator = t.mock.method(provider, 'generateStructuredJsonWithMeta', async () => ({
    provider: 'gemini', model: 'test', usedFallback: false, data,
  }));
  for (const topic of ['Giá CPU', 'CPU giá', 'Chi phí CPU', 'Hãng CPU', 'Nhiệt độ CPU', 'Tốc độ CPU']) {
    assert.equal((await compare(topic)).hasSufficientEvidence, false, topic);
  }
  assert.equal(generator.mock.callCount(), 0);
  const ok = await compare('CPU memory cache');
  assert.equal(ok.aiSource, 'gemini');
  assert.match(ok.synthesisMarkdown, /Alpha[^\n]*32 MB/);
  assert.match(ok.synthesisMarkdown, /Beta[^\n]*64 MB/);
  assert.match(ok.differences[0], /Alpha.*32 MB/);
  data.synthesisMarkdown = 'Alpha: 64 MB. Beta: 32 MB.';
  assert.equal((await compare('CPU memory cache')).aiSource, 'local');
  delete data.synthesisMarkdown;
  data.differences = ['Beta: 32 MB.'];
  assert.equal((await compare('CPU memory cache')).aiSource, 'local');
  delete data.differences;
  data.documentBreakdown[0].distinctPoint = facts[1];
  assert.equal((await compare('CPU memory cache')).aiSource, 'local');
  for (const [topic, fact] of [
    ['Nhiệt độ CPU', 'The CPU temperature is 65 degrees Celsius.'],
    ['Tốc độ CPU', 'The CPU operates at 3 GHz in this computer.'],
    ['Chi phí CPU', 'The CPU costs 250 USD per unit.'],
  ]) {
    facts.fill(fact);
    assert.equal((await compare(topic)).hasSufficientEvidence, true, topic);
  }
});
