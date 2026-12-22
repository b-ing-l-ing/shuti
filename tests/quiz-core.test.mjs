import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAnswer,
  isCorrect,
  optionStates,
  drawQuestions,
  answerStats,
  restoreSession,
} from '../quiz-core.js';

function makeQ(id, type, answer) {
  return { id, type, num: 1, stem: '题干', options: { A: 'a', B: 'b', C: 'c', D: 'd' }, answer };
}

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('normalizeAnswer 大写、去重、按字母升序', () => {
  assert.equal(normalizeAnswer('dba'), 'ABD');
  assert.equal(normalizeAnswer('aab'), 'AB');
  assert.equal(normalizeAnswer(''), '');
  assert.equal(normalizeAnswer('CA'), 'AC');
});

test('isCorrect 单选与多选判分', () => {
  const single = makeQ('s1', 'single', 'C');
  assert.equal(isCorrect(single, 'C'), true);
  assert.equal(isCorrect(single, 'A'), false);
  assert.equal(isCorrect(single, 'c'), true);

  const multi = makeQ('m1', 'multi', 'ABD');
  assert.equal(isCorrect(multi, 'ABD'), true);
  assert.equal(isCorrect(multi, 'DBA'), true);
  assert.equal(isCorrect(multi, 'AB'), false, '漏选判错');
  assert.equal(isCorrect(multi, 'ABCD'), false, '多选判错');
  assert.equal(isCorrect(multi, 'AC'), false);
});

test('optionStates 未确认时只反映选中态', () => {
  const single = makeQ('s1', 'single', 'C');
  assert.deepEqual(optionStates(single, '', false), { A: 'idle', B: 'idle', C: 'idle', D: 'idle' });
  assert.deepEqual(optionStates(single, 'B', false), { A: 'idle', B: 'selected', C: 'idle', D: 'idle' });

  const multi = makeQ('m1', 'multi', 'ABD');
  assert.deepEqual(optionStates(multi, 'CB', false), { A: 'idle', B: 'selected', C: 'selected', D: 'idle' });
});

test('optionStates 确认后：正确项为 correct，选中的错误项为 wrong', () => {
  const single = makeQ('s1', 'single', 'C');
  assert.deepEqual(optionStates(single, 'C', true), { A: 'idle', B: 'idle', C: 'correct', D: 'idle' });
  assert.deepEqual(optionStates(single, 'B', true), { A: 'idle', B: 'wrong', C: 'correct', D: 'idle' });

  const multi = makeQ('m1', 'multi', 'ABD');
  assert.deepEqual(optionStates(multi, 'ABD', true), { A: 'correct', B: 'correct', C: 'idle', D: 'correct' });
  assert.deepEqual(optionStates(multi, 'BC', true), { A: 'correct', B: 'correct', C: 'wrong', D: 'correct' });
  assert.deepEqual(optionStates(multi, 'AB', true), { A: 'correct', B: 'correct', C: 'idle', D: 'correct' });
});

test('drawQuestions 从题库无放回抽取 count 道且不修改原数组', () => {
  const pool = Array.from({ length: 734 }, (_, i) => makeQ(`q${i}`, 'single', 'A'));
  const snapshot = pool.map((q) => q.id);
  const picked = drawQuestions(pool, 100, lcg(123));
  assert.equal(picked.length, 100);
  assert.equal(new Set(picked.map((q) => q.id)).size, 100, '不能有重复题');
  for (const q of picked) assert.ok(pool.includes(q));
  assert.deepEqual(pool.map((q) => q.id), snapshot, '原数组不能被改动');
});

test('drawQuestions 结果由 rng 决定、不同种子顺序不同', () => {
  const pool = Array.from({ length: 200 }, (_, i) => makeQ(`q${i}`, 'single', 'A'));
  const a = drawQuestions(pool, 100, lcg(7)).map((q) => q.id);
  const b = drawQuestions(pool, 100, lcg(7)).map((q) => q.id);
  const c = drawQuestions(pool, 100, lcg(8)).map((q) => q.id);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('drawQuestions 边界：不足 count 全取、count 为 0、极端 rng 不产生重复', () => {
  const pool = Array.from({ length: 30 }, (_, i) => makeQ(`q${i}`, 'single', 'A'));
  assert.equal(drawQuestions(pool, 100, lcg(1)).length, 30);
  assert.deepEqual(drawQuestions(pool, 0, lcg(1)), []);

  const big = Array.from({ length: 200 }, (_, i) => makeQ(`q${i}`, 'single', 'A'));
  const picked = drawQuestions(big, 100, () => 0);
  assert.equal(new Set(picked.map((q) => q.id)).size, 100);
});

test('answerStats 统计已答、答对、答错、剩余', () => {
  const session = {
    ids: ['q1', 'q2', 'q3', 'q4'],
    answers: {
      q1: { selected: 'A', confirmed: true, correct: true },
      q2: { selected: 'B', confirmed: true, correct: false },
      q3: { selected: 'AB', confirmed: true, correct: false },
    },
  };
  assert.deepEqual(answerStats(session), { answered: 3, correct: 1, wrong: 2, remaining: 1 });
  assert.deepEqual(answerStats({ ids: ['q1'], answers: {} }), { answered: 0, correct: 0, wrong: 0, remaining: 1 });
});

test('restoreSession 无存储时新建 100 题会话', () => {
  const pool = Array.from({ length: 300 }, (_, i) => makeQ(`q${i}`, 'single', 'A'));
  const s = restoreSession(null, pool, { count: 100, rng: lcg(5) });
  assert.equal(s.fresh, true);
  assert.equal(s.ids.length, 100);
  assert.equal(s.index, 0);
  assert.deepEqual(s.answers, {});
});

test('restoreSession 正常恢复并重算对错、丢弃非法答案', () => {
  const pool = Array.from({ length: 300 }, (_, i) => makeQ(`q${i}`, 'single', 'C'));
  const saved = JSON.stringify({
    v: 1,
    ids: ['q1', 'q2', 'q3'],
    index: 2,
    answers: {
      q1: { selected: 'C', confirmed: true, correct: false }, // 存的对错不可信，需按题库重算
      q2: { selected: 'Z', confirmed: true, correct: true }, // 非法字母 → 丢弃
      nope: { selected: 'A', confirmed: true, correct: true }, // 不在本会话 → 丢弃
    },
  });
  const s = restoreSession(saved, pool, { count: 100, rng: lcg(1) });
  assert.equal(s.fresh, false);
  assert.deepEqual(s.ids, ['q1', 'q2', 'q3']);
  assert.equal(s.index, 2);
  assert.deepEqual(Object.keys(s.answers), ['q1']);
  assert.deepEqual(s.answers.q1, { selected: 'C', confirmed: true, correct: true });
});

test('restoreSession 遇到损坏 JSON、非法结构、不存在的题号时静默新建', () => {
  const pool = Array.from({ length: 300 }, (_, i) => makeQ(`q${i}`, 'single', 'A'));
  const badInputs = [
    '{not json',
    'null',
    JSON.stringify({ v: 99, ids: ['q1'], index: 0, answers: {} }),
    JSON.stringify({ v: 1, ids: [], index: 0, answers: {} }),
    JSON.stringify({ v: 1, ids: ['q1', 'q1'], index: 0, answers: {} }),
    JSON.stringify({ v: 1, ids: ['q1', 'ghost'], index: 0, answers: {} }),
  ];
  for (const raw of badInputs) {
    const s = restoreSession(raw, pool, { count: 100, rng: lcg(2) });
    assert.equal(s.fresh, true, `应重置: ${raw}`);
    assert.equal(s.ids.length, 100);
    assert.equal(s.index, 0);
    assert.deepEqual(s.answers, {});
  }
});

test('restoreSession index 越界时回到 0', () => {
  const pool = Array.from({ length: 300 }, (_, i) => makeQ(`q${i}`, 'single', 'A'));
  const raw = JSON.stringify({ v: 1, ids: ['q1', 'q2'], index: 99, answers: {} });
  const s = restoreSession(raw, pool, { count: 100, rng: lcg(2) });
  assert.equal(s.fresh, false);
  assert.equal(s.index, 0);
});
