import {
  LETTERS,
  normalizeAnswer,
  isCorrect,
  optionStates,
  drawQuestions,
  answerStats,
  restoreSession,
} from './quiz-core.js';

const STORAGE_KEY = 'shuti.session.v1';
const DRAW_COUNT = 100;

const bank = window.QUESTION_BANK;
const ALL_QUESTIONS = bank.units.flatMap((unit) => unit.questions);
const QUESTION_BY_ID = new Map(ALL_QUESTIONS.map((q) => [q.id, q]));
const UNIT_BY_ID = new Map(bank.units.map((u) => [u.id, u]));

const $ = (selector) => document.querySelector(selector);

let session = null;
let bankDetail = { unitId: null, type: 'single' };
let modalOpenedAt = 0;
/** 已选但未确认的草稿：questionId -> "AB" */
const drafts = new Map();

/* ---------------- 会话 ---------------- */

function loadSession() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  session = restoreSession(raw, ALL_QUESTIONS, { count: DRAW_COUNT });
  saveSession();
}

function saveSession() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ v: 1, ids: session.ids, index: session.index, answers: session.answers }),
    );
  } catch {
    /* 存储不可用时仍可继续答题 */
  }
}

function currentQuestion() {
  return QUESTION_BY_ID.get(session.ids[session.index]);
}

function startNewSession() {
  session = {
    v: 1,
    ids: drawQuestions(ALL_QUESTIONS, DRAW_COUNT).map((q) => q.id),
    index: 0,
    answers: {},
  };
  drafts.clear();
  saveSession();
}

/* ---------------- 刷题视图 ---------------- */

function renderQuiz() {
  const q = currentQuestion();
  if (!q) {
    startNewSession();
    renderQuiz();
    return;
  }

  const total = session.ids.length;
  const stats = answerStats(session);

  $('#quiz-progress').textContent = `第 ${session.index + 1} / ${total} 题`;
  const typeEl = $('#quiz-type');
  typeEl.textContent = q.type === 'single' ? '单选题' : '多选题';
  typeEl.classList.toggle('is-multi', q.type === 'multi');

  const wrongEl = $('#quiz-wrong');
  wrongEl.textContent = `错 ${stats.wrong} 题`;
  wrongEl.classList.toggle('has-wrong', stats.wrong > 0);
  $('#quiz-answered').textContent = `已答 ${stats.answered}`;

  const pct = total ? Math.round((stats.answered / total) * 100) : 0;
  const bar = $('#quiz-progressbar');
  bar.setAttribute('aria-valuenow', String(pct));
  bar.querySelector('.progress-fill').style.width = `${pct}%`;

  $('#quiz-stem').textContent = q.stem;

  const answer = session.answers[q.id];
  const confirmed = Boolean(answer);
  $('#quiz-hint').hidden = q.type !== 'multi' || confirmed;
  const selected = confirmed ? answer.selected : drafts.get(q.id) || '';
  const states = optionStates(q, selected, confirmed);

  const optionsEl = $('#quiz-options');
  optionsEl.classList.toggle('is-locked', confirmed);
  optionsEl.replaceChildren(
    ...LETTERS.map((letter) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option';
      btn.dataset.letter = letter;
      btn.setAttribute('aria-pressed', states[letter] === 'selected' ? 'true' : 'false');
      if (states[letter] === 'selected') btn.classList.add('is-selected');
      if (states[letter] === 'correct') btn.classList.add('is-correct');
      if (states[letter] === 'wrong') btn.classList.add('is-wrong');
      btn.disabled = confirmed;

      const letterEl = document.createElement('span');
      letterEl.className = 'option-letter';
      letterEl.textContent = letter;
      const textEl = document.createElement('span');
      textEl.className = 'option-text';
      textEl.textContent = q.options[letter];
      btn.append(letterEl, textEl);
      return btn;
    }),
  );

  const feedbackEl = $('#quiz-feedback');
  if (confirmed) {
    feedbackEl.hidden = false;
    feedbackEl.className = `feedback ${answer.correct ? 'good' : 'bad'}`;
    feedbackEl.textContent = answer.correct ? '回答正确' : `回答错误，正确答案：${q.answer}`;
  } else {
    feedbackEl.hidden = true;
    feedbackEl.className = 'feedback';
    feedbackEl.textContent = '';
  }

  const confirmBtn = $('#btn-confirm');
  confirmBtn.disabled = confirmed || !selected;
  confirmBtn.classList.toggle('is-done', confirmed);
  confirmBtn.textContent = confirmed ? '已确认' : '确认';

  $('#btn-prev').disabled = session.index === 0;
  $('#btn-next').textContent = session.index === total - 1 ? '完成' : '下一页';
}

function onOptionClick(letter) {
  const q = currentQuestion();
  if (!q || session.answers[q.id]) return;
  if (q.type === 'single') {
    drafts.set(q.id, letter);
  } else {
    const picked = new Set(normalizeAnswer(drafts.get(q.id) || ''));
    if (picked.has(letter)) picked.delete(letter);
    else picked.add(letter);
    const value = [...picked].sort().join('');
    if (value) drafts.set(q.id, value);
    else drafts.delete(q.id);
  }
  renderQuiz();
}

function onConfirm() {
  const q = currentQuestion();
  if (!q || session.answers[q.id]) return;
  const selected = normalizeAnswer(drafts.get(q.id) || '');
  if (!selected) return;
  session.answers[q.id] = { selected, confirmed: true, correct: isCorrect(q, selected) };
  drafts.delete(q.id);
  saveSession();
  renderQuiz();
  // 全部答完时自动弹出成绩
  if (answerStats(session).remaining === 0) openResult();
}

function goPrev() {
  if (session.index <= 0) return;
  session.index -= 1;
  saveSession();
  renderQuiz();
  window.scrollTo(0, 0);
}

function goNext() {
  const total = session.ids.length;
  if (session.index < total - 1) {
    session.index += 1;
    saveSession();
    renderQuiz();
    window.scrollTo(0, 0);
  } else {
    openResult();
  }
}

/* ---------------- 成绩弹层 ---------------- */

function openResult() {
  const stats = answerStats(session);
  const total = session.ids.length;
  const rate = stats.answered > 0 ? Math.round((stats.correct / stats.answered) * 100) : 0;

  $('#result-answered').textContent = `${stats.answered} / ${total}`;
  $('#result-correct').textContent = String(stats.correct);
  $('#result-wrong').textContent = String(stats.wrong);
  $('#result-rate').textContent = `${rate}%`;
  $('#result-ring').style.setProperty('--pct', `${rate}%`);
  $('#btn-continue').hidden = stats.remaining === 0;

  modalOpenedAt = Date.now();
  $('#result-modal').hidden = false;
  document.body.classList.add('modal-open');
}

function closeResult() {
  $('#result-modal').hidden = true;
  document.body.classList.remove('modal-open');
}

function onRedraw() {
  startNewSession();
  closeResult();
  showView('quiz');
  renderQuiz();
  window.scrollTo(0, 0);
}

/* ---------------- 题库视图 ---------------- */

function renderBankList() {
  $('#bank-subtitle').textContent =
    `共 ${bank.meta.total} 道选择题（单选 ${bank.meta.single} · 多选 ${bank.meta.multi}）· 按单元浏览`;

  const cards = bank.units.map((unit, index) => {
    const singleCount = unit.questions.filter((q) => q.type === 'single').length;
    const multiCount = unit.questions.filter((q) => q.type === 'multi').length;

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'unit-card';
    card.dataset.unit = unit.id;

    const no = document.createElement('span');
    no.className = 'unit-no';
    no.textContent = index === 0 ? '导' : String(index).padStart(2, '0');

    const info = document.createElement('span');
    info.className = 'unit-info';
    const title = document.createElement('span');
    title.className = 'unit-title';
    title.textContent = unit.title;
    const meta = document.createElement('span');
    meta.className = 'unit-meta';
    meta.textContent = `单选 ${singleCount} · 多选 ${multiCount}`;
    info.append(title, meta);

    const arrow = document.createElement('span');
    arrow.className = 'unit-arrow';
    arrow.textContent = '›';
    arrow.setAttribute('aria-hidden', 'true');

    card.append(no, info, arrow);
    card.addEventListener('click', () => openUnit(unit.id));
    return card;
  });
  $('#bank-list').replaceChildren(...cards);
}

function openUnit(unitId) {
  if (!UNIT_BY_ID.has(unitId)) return;
  bankDetail = { unitId, type: 'single' };
  renderBankDetail();
  showView('bank-detail');
  window.scrollTo(0, 0);
}

function renderBankDetail() {
  const unit = UNIT_BY_ID.get(bankDetail.unitId);
  if (!unit) return;
  $('#bank-detail-title').textContent = unit.title;

  const single = unit.questions.filter((q) => q.type === 'single');
  const multi = unit.questions.filter((q) => q.type === 'multi');

  const tabs = [
    { type: 'single', label: `单选题 (${single.length})` },
    { type: 'multi', label: `多选题 (${multi.length})` },
  ].map(({ type, label }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.dataset.type = type;
    btn.textContent = label;
    const active = bankDetail.type === type;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (bankDetail.type === type) return;
      bankDetail.type = type;
      renderBankDetail();
      window.scrollTo(0, 0);
    });
    return btn;
  });
  $('#bank-tabs').replaceChildren(...tabs);

  const questions = bankDetail.type === 'single' ? single : multi;
  const cards = questions.map((q) => {
    const card = document.createElement('article');
    card.className = 'bank-question';
    card.dataset.qid = q.id;

    const stem = document.createElement('p');
    stem.className = 'bank-q-stem';
    const num = document.createElement('span');
    num.className = 'bank-q-num';
    num.textContent = `${q.num}.`;
    stem.append(num, document.createTextNode(q.stem));

    const options = document.createElement('div');
    options.className = 'bank-options';
    for (const letter of LETTERS) {
      const row = document.createElement('div');
      row.className = 'bank-option';
      if (q.answer.includes(letter)) row.classList.add('is-correct');
      const l = document.createElement('span');
      l.className = 'bank-option-letter';
      l.textContent = `${letter}.`;
      const t = document.createElement('span');
      t.textContent = q.options[letter];
      row.append(l, t);
      options.append(row);
    }

    const answer = document.createElement('div');
    answer.className = 'bank-answer';
    answer.textContent = `答案：${q.answer}`;

    card.append(stem, options, answer);
    return card;
  });
  $('#bank-questions').replaceChildren(...cards);
}

/* ---------------- 视图切换 ---------------- */

function showView(name) {
  $('#view-quiz').hidden = name !== 'quiz';
  $('#view-bank').hidden = name !== 'bank';
  $('#view-bank-detail').hidden = name !== 'bank-detail';
  for (const tab of document.querySelectorAll('.tabbar .tab')) {
    const isActive =
      (tab.dataset.tab === 'quiz' && name === 'quiz') ||
      (tab.dataset.tab === 'bank' && name !== 'quiz');
    tab.classList.toggle('is-active', isActive);
    if (isActive) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}

/* ---------------- 事件绑定与启动 ---------------- */

function bindEvents() {
  $('#quiz-options').addEventListener('click', (event) => {
    const btn = event.target.closest('.option');
    if (btn) onOptionClick(btn.dataset.letter);
  });
  $('#btn-confirm').addEventListener('click', onConfirm);
  $('#btn-prev').addEventListener('click', goPrev);
  $('#btn-next').addEventListener('click', goNext);

  $('#btn-continue').addEventListener('click', closeResult);
  $('#btn-close-result').addEventListener('click', closeResult);
  $('#btn-redraw').addEventListener('click', onRedraw);
  $('#result-modal').addEventListener('click', (event) => {
    // 刚打开时忽略遮罩点击：防止连点“完成”的第二击把弹层立刻关掉
    if (event.target === $('#result-modal') && Date.now() - modalOpenedAt > 400) closeResult();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#result-modal').hidden) closeResult();
  });

  $('#btn-bank-back').addEventListener('click', () => {
    showView('bank');
    window.scrollTo(0, 0);
  });

  for (const tab of document.querySelectorAll('.tabbar .tab')) {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      if (target === 'quiz') {
        showView('quiz');
        renderQuiz();
      } else {
        showView('bank');
      }
      window.scrollTo(0, 0);
    });
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!location.protocol.startsWith('http')) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* 离线能力不可用时不影响在线使用 */
    });
  });
}

function init() {
  loadSession();
  renderQuiz();
  renderBankList();
  bindEvents();
  showView('quiz');
  registerServiceWorker();
}

init();
