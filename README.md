# 马原刷题

《马克思主义基本原理》练习题刷题器 —— 纯静态 PWA，手机浏览器打开即用，添加到主屏幕后可完全离线使用，无需登录。

> 在线地址：<https://b-ing-l-ing.github.io/shuti/>（手机打开后可“添加到主屏幕”离线使用）

- **题库**：由 `2025版马原练习题(1).docx` 解析而来，共 **734 道** 选择题（单选 450 · 多选 284），按导论 + 第一章～第七章共 8 个单元组织。
- **刷题**：每次从全库随机抽 **100 道**（单选多选混合、不重复），每题一页。选择后点「确认」立即判分：正确选项标为淡绿色，选错的选项标为红色；支持上一页 / 下一页回看（状态保留、不可重答）、顶部显示题号与错题数、答完出成绩小结并可「再抽一套」。答题进度自动保存在本机，关闭后重开可继续。
- **题库**：按单元浏览全部单选题、多选题及正确答案（正确选项高亮 + “答案：XX”）。

## 本地预览

```bash
python -m http.server 8000
# 打开 http://localhost:8000/
```

> 请通过 `http(s)` 或 `localhost` 访问（上面的本地服务或部署后的 GitHub Pages）；直接双击 `index.html`（`file://`）会因浏览器限制无法加载模块脚本。Service Worker / 离线能力需要 `https` 或 `localhost`。

## 部署到 GitHub Pages

1. 在 GitHub 新建公开仓库，例如 `shuti`。
2. 推送本仓库的 `main` 分支：`git remote add origin https://github.com/<你的用户名>/shuti.git && git push -u origin main`
3. 仓库 **Settings → Pages**：Source 选 `Deploy from a branch`，Branch 选 `main` + `/ (root)`，保存。
4. 一两分钟后手机访问 `https://<你的用户名>.github.io/shuti/`，浏览器菜单选「添加到主屏幕」。首次打开后所有资源已缓存，之后断网也可使用。

## 目录结构

```
index.html             页面骨架（刷题 / 题库 / 题库详情 / 底部导航 / 成绩弹层）
styles.css             全部样式（手机竖屏优先）
quiz-core.js           纯逻辑：抽题、判分、选项状态、统计、会话恢复
app.js                 视图渲染、事件、localStorage 持久化、SW 注册
data.js                解析产物：window.QUESTION_BANK（734 题）
manifest.webmanifest   PWA 清单
sw.js                  Service Worker（预缓存全部静态资源）
icons/                 192 / 512 / apple-touch 图标
tools/parse_docx.py    解析 docx 生成 data.js（可重复运行，内置校验）
tools/make_icons.py    用 Pillow 生成图标
tests/                 pytest / node:test / Playwright 端到端测试
docs/superpowers/      设计文档与实现计划
```

## 开发与测试

```bash
# 重新解析文档（改了 docx 后运行，生成 data.js）
python tools/parse_docx.py

# 重新生成图标
python tools/make_icons.py

# 解析器测试（全量计数、字段校验、已知排版缺陷还原）
python -m pytest tests/test_parse_docx.py -q

# 核心逻辑单元测试
node --test tests/quiz-core.test.mjs

# 端到端测试（需要本机 Chrome；先 npm install）
npm install
node tests/e2e.mjs
```
