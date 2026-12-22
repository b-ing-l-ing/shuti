// 端到端验证：本机静态服务 + 本机 Chrome（playwright-core）
// 运行: node tests/e2e.mjs
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      let rel;
      if (urlPath === '/' || urlPath === '/shuti' || urlPath === '/shuti/') rel = 'index.html';
      else if (urlPath.startsWith('/shuti/')) rel = urlPath.slice('/shuti/'.length);
      else rel = urlPath.replace(/^\/+/, '');
      const file = path.resolve(ROOT, rel);
      if (!file.startsWith(ROOT)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const data = await fs.readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

const bank = JSON.parse(
  (await fs.readFile(path.join(ROOT, 'data.js'), 'utf8'))
    .replace(/^window\.QUESTION_BANK\s*=\s*/, '')
    .replace(/;\s*$/, ''),
);
const ALL = bank.units.flatMap((u) => u.questions);
const BY_ID = new Map(ALL.map((q) => [q.id, q]));
const LETTERS = ['A', 'B', 'C', 'D'];

const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();

async function newPage(browser, { seed = null, viewport = { width: 390, height: 844 } } = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'zh-CN' });
  if (seed !== null) {
    await ctx.addInitScript((raw) => {
      if (!sessionStorage.getItem('__seeded')) {
        localStorage.setItem('shuti.session.v1', raw);
        sessionStorage.setItem('__seeded', '1');
      }
    }, seed);
  }
  const page = await ctx.newPage();
  page._errors = [];
  page.on('pageerror', (e) => page._errors.push(String(e)));
  return { ctx, page };
}

async function openApp(page, base) {
  await page.goto(base + '/index.html', { waitUntil: 'load' });
  await page.waitForSelector('#view-quiz', { timeout: 5000 });
}

async function optionState(page, letter) {
  return page.evaluate((l) => {
    const el = document.querySelector(`#quiz-options .option[data-letter="${l}"]`);
    if (!el) return null;
    return {
      selected: el.classList.contains('is-selected'),
      correct: el.classList.contains('is-correct'),
      wrong: el.classList.contains('is-wrong'),
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
      text: el.textContent.replace(/\s+/g, ' ').trim(),
    };
  }, letter);
}

async function allOptionStates(page) {
  const out = {};
  for (const l of LETTERS) out[l] = await optionState(page, l);
  return out;
}

async function readSession(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('shuti.session.v1') || 'null'));
}

function makeSession(ids, index = 0, answers = {}) {
  return JSON.stringify({ v: 1, ids, index, answers });
}

// 固定夹具题：单选(错选) / 单选(答对) / 多选(漏选+错选)
const qSingleA = ALL.find((q) => q.type === 'single' && q.answer === 'C');
const qSingleB = ALL.find((q) => q.type === 'single' && q.answer === 'A');
const qMulti = ALL.find((q) => q.type === 'multi' && q.answer.length === 2);
const multiWrong = LETTERS.find((l) => !qMulti.answer.includes(l));
assert.ok(qSingleA && qSingleB && qMulti && multiWrong, '夹具题查找失败');

const { server, port } = await startServer();
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let failures = 0;

async function run(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    console.log(`✓ ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    failures += 1;
    console.error(`✗ ${name}\n  ${(err && err.stack) || err}`);
  }
}

// ---------- 用例 ----------

await run('首次进入：自动抽 100 道不重复题，页面与题库一致', async () => {
  const { ctx, page } = await newPage(browser);
  try {
    await openApp(page, base);
    const session = await readSession(page);
    assert.ok(session, '应写入会话');
    assert.equal(session.ids.length, 100);
    assert.equal(new Set(session.ids).size, 100, '100 题不重复');
    assert.ok(session.ids.every((id) => BY_ID.has(id)), '题目都在题库中');
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 1 / 100 题');
    assert.equal(norm(await page.locator('#quiz-wrong').textContent()), '错 0 题');
    const q = BY_ID.get(session.ids[0]);
    assert.equal(norm(await page.locator('#quiz-stem').textContent()), norm(q.stem));
    for (const l of LETTERS) {
      const st = await optionState(page, l);
      assert.ok(st.text.includes(q.options[l]), `选项 ${l} 文本应与题库一致`);
      assert.equal(st.selected, false);
      assert.equal(st.correct, false);
      assert.equal(st.wrong, false);
    }
    assert.equal(norm(await page.locator('#quiz-type').textContent()), q.type === 'single' ? '单选题' : '多选题');
    assert.equal(await page.locator('#btn-confirm').isDisabled(), true, '未选择时确认禁用');
    assert.equal(await page.locator('#btn-prev').isDisabled(), true, '第一题上一页禁用');
    assert.equal(await page.locator('#quiz-feedback').isVisible(), false, '未确认不显示结果条');
    assert.equal(await page.locator('#result-modal').isVisible(), false);
    assert.deepEqual(page._errors, []);
  } finally {
    await ctx.close();
  }
});

await run('单选：错选标红并标出正确项；确认后锁定；计数/翻页/刷新恢复', async () => {
  const ids = [qSingleA.id, qSingleB.id, qMulti.id];
  const { ctx, page } = await newPage(browser, { seed: makeSession(ids) });
  try {
    await openApp(page, base);
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 1 / 3 题');
    assert.equal(norm(await page.locator('#quiz-type').textContent()), '单选题');

    // q1: 答案为 C，选 A（错）
    await page.locator('#quiz-options .option[data-letter="A"]').click();
    let st = await allOptionStates(page);
    assert.equal(st.A.selected, true);
    assert.equal(st.C.selected, false);
    assert.equal(await page.locator('#btn-confirm').isDisabled(), false);
    // 单选切换选择
    await page.locator('#quiz-options .option[data-letter="B"]').click();
    st = await allOptionStates(page);
    assert.equal(st.A.selected, false, '单选再点别的应切换');
    assert.equal(st.B.selected, true);
    await page.locator('#quiz-options .option[data-letter="A"]').click();

    // 连点两次确认也不应重复计错或改写答案
    await page.evaluate(() => {
      const btn = document.querySelector('#btn-confirm');
      btn.click();
      btn.click();
    });
    st = await allOptionStates(page);
    assert.equal(st.C.correct, true, '正确项应淡绿');
    assert.equal(st.A.wrong, true, '错选项应标红');
    assert.equal(st.A.correct, false);
    assert.equal(st.B.wrong, false);
    assert.equal(st.D.wrong, false);
    const fb = norm(await page.locator('#quiz-feedback').textContent());
    assert.match(fb, /回答错误/);
    assert.match(fb, /正确答案：C/);
    assert.equal(await page.locator('#btn-confirm').isDisabled(), true, '确认后锁定');
    assert.equal(norm(await page.locator('#quiz-wrong').textContent()), '错 1 题');

    // 锁定后点击其它选项不应改变结果
    await page.locator('#quiz-options .option[data-letter="D"]').click({ force: true }).catch(() => {});
    const stLocked = await allOptionStates(page);
    assert.equal(stLocked.D.selected, false);
    assert.equal(stLocked.D.wrong, false);
    assert.equal(stLocked.C.correct, true);

    // q2: 答对
    await page.locator('#btn-next').click();
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 2 / 3 题');
    assert.equal(norm(await page.locator('#quiz-stem').textContent()), norm(qSingleB.stem));
    await page.locator('#quiz-options .option[data-letter="A"]').click();
    await page.locator('#btn-confirm').click();
    st = await allOptionStates(page);
    assert.equal(st.A.correct, true);
    assert.equal(LETTERS.some((l) => st[l].wrong), false, '答对时不应有红标');
    assert.match(norm(await page.locator('#quiz-feedback').textContent()), /回答正确/);
    assert.equal(norm(await page.locator('#quiz-wrong').textContent()), '错 1 题', '答对不加错题数');

    // q3: 多选 —— 漏选一个正确项 + 选一个错误项
    await page.locator('#btn-next').click();
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 3 / 3 题');
    assert.equal(norm(await page.locator('#quiz-type').textContent()), '多选题');
    assert.equal(norm(await page.locator('#btn-next').textContent()), '完成');
    const a0 = qMulti.answer[0];
    await page.locator(`#quiz-options .option[data-letter="${a0}"]`).click();
    await page.locator(`#quiz-options .option[data-letter="${multiWrong}"]`).click();
    st = await allOptionStates(page);
    assert.equal(st[a0].selected, true);
    assert.equal(st[multiWrong].selected, true, '多选可同时选中多个');
    await page.locator('#btn-confirm').click();
    st = await allOptionStates(page);
    for (const l of qMulti.answer) assert.equal(st[l].correct, true, `多选正确项 ${l} 应标绿`);
    assert.equal(st[multiWrong].wrong, true, '多选选中的错误项标红');
    assert.match(norm(await page.locator('#quiz-feedback').textContent()), new RegExp(`正确答案：${qMulti.answer}`));
    assert.equal(norm(await page.locator('#quiz-wrong').textContent()), '错 2 题');

    // 3 题全部答完：自动弹出成绩弹层
    assert.equal(await page.locator('#result-modal').isVisible(), true, '全部答完应自动出成绩');
    assert.equal(norm(await page.locator('#result-answered').textContent()), '3 / 3');
    assert.equal(norm(await page.locator('#result-correct').textContent()), '1');
    assert.equal(norm(await page.locator('#result-wrong').textContent()), '2');
    assert.equal(await page.locator('#btn-continue').isVisible(), false);
    await page.locator('#btn-close-result').click();
    assert.equal(await page.locator('#result-modal').isVisible(), false);

    // 回看：上一页状态保留
    await page.locator('#btn-prev').click();
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 2 / 3 题');
    st = await allOptionStates(page);
    assert.equal(st.A.correct, true);
    assert.match(norm(await page.locator('#quiz-feedback').textContent()), /回答正确/);
    await page.locator('#btn-prev').click();
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 1 / 3 题');
    st = await allOptionStates(page);
    assert.equal(st.A.wrong, true);
    assert.equal(st.C.correct, true);
    assert.equal(await page.locator('#btn-prev').isDisabled(), true, '第一题上一页禁用');

    // 翻到第 2 题后刷新，验证恢复
    await page.locator('#btn-next').click();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#view-quiz');
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 2 / 3 题');
    assert.equal(norm(await page.locator('#quiz-wrong').textContent()), '错 2 题');
    st = await allOptionStates(page);
    assert.equal(st.A.correct, true);
    assert.equal(await page.locator('#btn-confirm').isDisabled(), true);
    assert.deepEqual(page._errors, []);
  } finally {
    await ctx.close();
  }
});

await run('完成最后一道题出成绩；未答完可继续答题；再抽一套重开 100 题', async () => {
  const ids = [qSingleA.id, qSingleB.id];
  const { ctx, page } = await newPage(browser, { seed: makeSession(ids) });
  try {
    await openApp(page, base);
    // 直接翻到最后一题不答题，点“完成”
    await page.locator('#btn-next').click();
    await page.locator('#btn-next').click();
    assert.equal(norm(await page.locator('#btn-next').textContent()), '完成');
    assert.equal(await page.locator('#result-modal').isVisible(), true, '最后一道点完成应出成绩');
    assert.equal(norm(await page.locator('#result-answered').textContent()), '0 / 2');
    assert.equal(await page.locator('#btn-continue').isVisible(), true, '有未答题时显示继续答题');
    await page.locator('#btn-continue').click();
    assert.equal(await page.locator('#result-modal').isVisible(), false);
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 2 / 2 题');

    // 回去答完两题（q2 对、q1 错）；q1 是最后一道未答题且不在末页
    await page.locator('#quiz-options .option[data-letter="A"]').click();
    await page.locator('#btn-confirm').click();
    assert.equal(await page.locator('#result-modal').isVisible(), false, '还有未答题时不自动出成绩');
    await page.locator('#btn-prev').click();
    await page.locator('#quiz-options .option[data-letter="A"]').click();
    await page.locator('#btn-confirm').click();
    assert.equal(await page.locator('#result-modal').isVisible(), true, '补完最后一道未答题应自动出成绩');
    assert.equal(norm(await page.locator('#result-answered').textContent()), '2 / 2');
    assert.equal(norm(await page.locator('#result-correct').textContent()), '1');
    assert.equal(norm(await page.locator('#result-wrong').textContent()), '1');
    assert.equal(norm(await page.locator('#result-rate').textContent()), '50%');
    assert.equal(await page.locator('#btn-continue').isVisible(), false);

    // 再抽一套
    await page.locator('#btn-redraw').click();
    assert.equal(await page.locator('#result-modal').isVisible(), false);
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 1 / 100 题');
    assert.equal(norm(await page.locator('#quiz-wrong').textContent()), '错 0 题');
    const session = await readSession(page);
    assert.equal(session.ids.length, 100);
    assert.equal(new Set(session.ids).size, 100);
    assert.deepEqual(session.answers, {});
    assert.deepEqual(page._errors, []);
  } finally {
    await ctx.close();
  }
});

await run('双击“完成”不会把成绩弹层闪关；稍后点遮罩可关闭', async () => {
  const seededAnswers = {
    [qSingleA.id]: { selected: 'A', confirmed: true, correct: false },
    [qSingleB.id]: { selected: 'A', confirmed: true, correct: true },
  };
  const { ctx, page } = await newPage(browser, {
    seed: makeSession([qSingleA.id, qSingleB.id], 1, seededAnswers),
  });
  try {
    await openApp(page, base);
    assert.equal(norm(await page.locator('#btn-next').textContent()), '完成');
    const box = await page.locator('#btn-next').boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(150);
    assert.equal(await page.locator('#result-modal').isVisible(), true, '第二击不应把刚打开的弹层关掉');
    await page.waitForTimeout(450);
    await page.mouse.click(8, 8);
    assert.equal(await page.locator('#result-modal').isVisible(), false, '超过防抖时间后点遮罩可关闭');
    assert.deepEqual(page._errors, []);
  } finally {
    await ctx.close();
  }
});

await run('损坏的 localStorage 会话静默重置为新会话，不白屏', async () => {
  for (const raw of ['{bad json', JSON.stringify({ v: 1, ids: ['ghost-1'], index: 0, answers: {} })]) {
    const { ctx, page } = await newPage(browser, { seed: raw });
    try {
      await openApp(page, base);
      assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 1 / 100 题');
      const session = await readSession(page);
      assert.equal(session.ids.length, 100);
      assert.deepEqual(page._errors, []);
    } finally {
      await ctx.close();
    }
  }
});

await run('题库：按 8 个单元浏览，单选/多选切换，正确答案高亮与答案标注', async () => {
  const { ctx, page } = await newPage(browser);
  try {
    await openApp(page, base);
    await page.locator('[data-tab="bank"]').click();
    assert.equal(await page.locator('#view-bank').isVisible(), true);
    assert.equal(await page.locator('#view-quiz').isVisible(), false);
    assert.equal(await page.locator('#bank-list .unit-card').count(), 8);
    const first = page.locator('#bank-list .unit-card[data-unit="u0"]');
    assert.match(norm(await first.textContent()), /导论/);
    assert.match(norm(await first.textContent()), /单选 22/);
    assert.match(norm(await first.textContent()), /多选 13/);

    await first.click();
    assert.equal(await page.locator('#view-bank-detail').isVisible(), true);
    assert.match(norm(await page.locator('#bank-detail-title').textContent()), /导论/);
    // 默认单选
    const singleQs = bank.units[0].questions.filter((q) => q.type === 'single');
    assert.equal(await page.locator('#bank-questions .bank-question').count(), singleQs.length);
    assert.match(norm(await page.locator('#bank-tabs [data-type="single"]').textContent()), /单选题.*22/);
    const card0 = page.locator('#bank-questions .bank-question').first();
    assert.match(norm(await card0.textContent()), /马克思主义是/);
    assert.match(norm(await card0.locator('.bank-answer').textContent()), /答案：A/);
    assert.equal(await card0.locator('.bank-option.is-correct').count(), 1, '正确答案选项高亮');
    assert.match(norm(await card0.locator('.bank-option.is-correct').textContent()), /无产阶级思想的科学体系/);

    // 切到多选
    await page.locator('#bank-tabs [data-type="multi"]').click();
    const multiQs = bank.units[0].questions.filter((q) => q.type === 'multi');
    assert.equal(await page.locator('#bank-questions .bank-question').count(), multiQs.length);
    const m0 = page.locator('#bank-questions .bank-question').first();
    const firstMulti = multiQs[0];
    assert.match(norm(await m0.locator('.bank-answer').textContent()), new RegExp(`答案：${firstMulti.answer}`));
    assert.equal(await m0.locator('.bank-option.is-correct').count(), firstMulti.answer.length);

    // 返回再进另一单元
    await page.locator('#btn-bank-back').click();
    assert.equal(await page.locator('#view-bank').isVisible(), true);
    await page.locator('#bank-list .unit-card[data-unit="u5"]').click();
    assert.match(norm(await page.locator('#bank-detail-title').textContent()), /第五章/);
    assert.equal(await page.locator('#bank-questions .bank-question').count(), 33);
    // 切回刷题
    await page.locator('[data-tab="quiz"]').click();
    assert.equal(await page.locator('#view-quiz').isVisible(), true);
    assert.deepEqual(page._errors, []);
  } finally {
    await ctx.close();
  }
});

await run('390×844 手机视口：刷题/题库/详情均无横向溢出', async () => {
  const { ctx, page } = await newPage(browser);
  try {
    await openApp(page, base);
    const noOverflow = async (label) => {
      const { scrollW, clientW } = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));
      assert.ok(scrollW <= clientW, `${label} 横向溢出: scrollWidth=${scrollW} clientWidth=${clientW}`);
    };
    await noOverflow('刷题页');
    await page.locator('[data-tab="bank"]').click();
    await noOverflow('题库页');
    await page.locator('#bank-list .unit-card[data-unit="u1"]').click();
    await noOverflow('题库详情');
    assert.deepEqual(page._errors, []);
  } finally {
    await ctx.close();
  }
});

await run('PWA：manifest 与图标齐全，Service Worker 预缓存并支持断网使用', async () => {
  // manifest 与图标文件
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, '马原刷题');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192'));
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
  for (const icon of manifest.icons) {
    await fs.access(path.join(ROOT, icon.src.replace(/^\.\//, '')));
  }
  const html = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /rel="manifest"/);
  assert.match(html, /apple-touch-icon/);

  const { ctx, page } = await newPage(browser);
  try {
    await openApp(page, base);
    // 等 SW 安装激活并接管页面
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
      await page.reload({ waitUntil: 'load' });
    }
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 5000 });

    const cached = await page.evaluate(async () => {
      const out = {};
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        out[name] = (await cache.keys()).map((req) => new URL(req.url).pathname);
      }
      return out;
    });
    const paths = cached['shuti-v1'] || [];
    for (const asset of ['/', '/index.html', '/styles.css', '/quiz-core.js', '/app.js', '/data.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png']) {
      assert.ok(paths.includes(asset), `预缓存缺少 ${asset}: ${JSON.stringify(paths)}`);
    }

    // 断网刷新仍可进入并答题
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#view-quiz', { timeout: 5000 });
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 1 / 100 题');
    const session = await readSession(page);
    const q = BY_ID.get(session.ids[0]);
    const letter = q.type === 'single' ? q.answer : q.answer[0];
    await page.locator(`#quiz-options .option[data-letter="${letter}"]`).click();
    await page.locator('#btn-confirm').click();
    assert.equal(await page.locator('#quiz-feedback').isVisible(), true, '离线状态下也能正常作答');
    assert.equal(await page.locator('#btn-confirm').isDisabled(), true);
    await ctx.setOffline(false);
    assert.deepEqual(page._errors, []);
  } finally {
    await ctx.close();
  }
});

await run('子路径部署模拟 /shuti/（对应 GitHub Pages 项目站点）可安装可离线', async () => {
  const { ctx, page } = await newPage(browser);
  try {
    await page.goto(base + '/shuti/index.html', { waitUntil: 'load' });
    await page.waitForSelector('#view-quiz', { timeout: 5000 });
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 1 / 100 题');
    const hrefs = await page.evaluate(() => ({
      manifest: new URL(document.querySelector('link[rel="manifest"]').href).pathname,
      icon: new URL(document.querySelector('link[rel="apple-touch-icon"]').href).pathname,
    }));
    assert.equal(hrefs.manifest, '/shuti/manifest.webmanifest');
    assert.equal(hrefs.icon, '/shuti/icons/apple-touch-icon.png');

    const reg = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return { scope: registration.scope, script: registration.active && registration.active.scriptURL };
    });
    assert.ok(reg.scope.endsWith('/shuti/'), `SW scope 应为 /shuti/: ${reg.scope}`);
    assert.ok(reg.script.endsWith('/shuti/sw.js'), `SW 脚本应位于 /shuti/sw.js: ${reg.script}`);
    if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
      await page.reload({ waitUntil: 'load' });
    }
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 5000 });

    const cached = await page.evaluate(async () => {
      const names = await caches.keys();
      const cache = await caches.open(names.find((n) => n.startsWith('shuti-')) || names[0]);
      return (await cache.keys()).map((req) => new URL(req.url).pathname);
    });
    for (const asset of ['/shuti/index.html', '/shuti/app.js', '/shuti/data.js', '/shuti/manifest.webmanifest']) {
      assert.ok(cached.includes(asset), `子路径缓存缺少 ${asset}: ${JSON.stringify(cached)}`);
    }

    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#view-quiz', { timeout: 5000 });
    assert.equal(norm(await page.locator('#quiz-progress').textContent()), '第 1 / 100 题');
    await ctx.setOffline(false);
    assert.deepEqual(page._errors, []);
  } finally {
    await ctx.close();
  }
});

await browser.close();
server.close();

if (failures > 0) {
  console.error(`\n${failures} 个 E2E 用例失败`);
  process.exit(1);
}
console.log('\n全部 E2E 用例通过');
