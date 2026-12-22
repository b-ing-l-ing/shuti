// 刷题核心纯逻辑（无 DOM 依赖），浏览器与 node 测试共用。
export const LETTERS = ['A', 'B', 'C', 'D'];
export const SESSION_VERSION = 1;

/** 答案字母规范化：大写、去重、升序。 */
export function normalizeAnswer(letters) {
  const set = new Set();
  for (const ch of String(letters ?? '').toUpperCase()) {
    if (LETTERS.includes(ch)) set.add(ch);
  }
  return [...set].sort().join('');
}

/** 判分：规范化后与标准答案完全一致才算对（多选漏选/多选均判错）。 */
export function isCorrect(question, selected) {
  return normalizeAnswer(selected) === normalizeAnswer(question.answer);
}

/**
 * 每个选项的展示状态。
 * 未确认：idle | selected；已确认：correct（正确项，淡绿）| wrong（选中的错误项，红）| idle。
 */
export function optionStates(question, selected, confirmed) {
  const sel = new Set(normalizeAnswer(selected));
  const ans = new Set(question.answer);
  const states = {};
  for (const letter of LETTERS) {
    if (!confirmed) states[letter] = sel.has(letter) ? 'selected' : 'idle';
    else if (ans.has(letter)) states[letter] = 'correct';
    else if (sel.has(letter)) states[letter] = 'wrong';
    else states[letter] = 'idle';
  }
  return states;
}

/** 无放回均匀随机抽取前 count 道（不足则全取）；不修改传入数组。 */
export function drawQuestions(all, count, rng = Math.random) {
  const n = all.length;
  const k = Math.max(0, Math.min(count, n));
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < k; i++) {
    const j = Math.min(i + Math.floor(rng() * (n - i)), n - 1);
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, k).map((i) => all[i]);
}

/** 会话统计：已答、答对、答错（只统计已确认的）、剩余。 */
export function answerStats(session) {
  const ids = session.ids || [];
  const answers = session.answers || {};
  let correct = 0;
  let wrong = 0;
  for (const id of ids) {
    const a = answers[id];
    if (a && a.confirmed) {
      if (a.correct) correct += 1;
      else wrong += 1;
    }
  }
  return { answered: correct + wrong, correct, wrong, remaining: ids.length - correct - wrong };
}

/**
 * 从 localStorage 原始值恢复会话；损坏/不兼容/引用不存在的题时静默新建。
 * 已存答案的对错一律按题库重算，丢弃非法答案。
 */
export function restoreSession(raw, allQuestions, { count = 100, rng = Math.random } = {}) {
  const byId = new Map(allQuestions.map((q) => [q.id, q]));
  const fresh = () => ({
    v: SESSION_VERSION,
    ids: drawQuestions(allQuestions, count, rng).map((q) => q.id),
    index: 0,
    answers: {},
    fresh: true,
  });

  if (raw == null || raw === '') return fresh();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return fresh();
  }
  if (!data || typeof data !== 'object' || data.v !== SESSION_VERSION || !Array.isArray(data.ids)) {
    return fresh();
  }
  const ids = data.ids;
  if (ids.length === 0 || new Set(ids).size !== ids.length) return fresh();
  if (!ids.every((id) => typeof id === 'string' && byId.has(id))) return fresh();

  let index = Number.isInteger(data.index) ? data.index : 0;
  if (index < 0 || index >= ids.length) index = 0;

  const answers = {};
  if (data.answers && typeof data.answers === 'object' && !Array.isArray(data.answers)) {
    const idSet = new Set(ids);
    for (const [id, a] of Object.entries(data.answers)) {
      if (!idSet.has(id) || !a || typeof a !== 'object') continue;
      const selected = normalizeAnswer(a.selected);
      if (!selected) continue;
      answers[id] = {
        selected,
        confirmed: true,
        correct: isCorrect(byId.get(id), selected),
      };
    }
  }
  return { v: SESSION_VERSION, ids, index, answers, fresh: false };
}
