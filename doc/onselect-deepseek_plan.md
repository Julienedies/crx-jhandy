# 划词菜单新增 DeepSeek 问答按钮

> 状态：已完成（2026-12-06）｜千问 placeholder 残留问题已由用户确认解决；豆包未单独确认

## 1. 目标（用户原话诉求）

> "在当前的框架下，我要添加一个 deepseek 按钮，功能：选中文本后，点击该按钮，可以直接打开 deepseek 网页，就文本内容问答，按最简单简洁的方式去实现。"
>
> 补充："选中的文本都很小，不会超过几十个字符"；"manifest.json 不用构建"。

## 2. 背景与证据

- `src/content_scripts/js/on-select.js:41-257`：划词后弹出 `#crx_jhandy_oncontextmenu` 菜单，菜单项靠 `create_$elm()` 里的事件委托绑定。
- `src/content_scripts/js/on-select.js:178-183`：已有通用跳转处理器 `[data-url]`，把 URL 中的 `*` 换成 `encodeURIComponent(选中文本)` 后 `window.open`。
- `src/content_scripts/js/on-select.js:246`：划词时 `document.execCommand('copy')` 会把文本写进剪贴板。
- `src/content_scripts/js/on-select.html`：菜单模板，3 个 `<section>`，按钮以 `<button todo="xxx">` / `<button data-url="...">` 两种形式存在。
- `manifest.json`（仓库根目录）：`manifest_version: 3`，`host_permissions` 已含 `<all_urls>`（第 40 行），`background.service_worker = dist/background.js`。
- `.build/webpack/config.js:42` + `.build/webpack/utils.js:19-27`：glob 自动扫描 `src/content_scripts/js/**.js` 生成 entry（键名 `content_scripts/js/<文件名>`），**新增 content script 不需要改 webpack 配置**。
- `src/js/lib/chromeApi.js:13/28/31`：`chrome_storage` 包装的是 `chrome.storage.sync`。

### 已排除的方案

- **URL 预填（`https://chat.deepseek.com/?q=*`）**：用户实测 DeepSeek 页面不支持 URL query；抓取 `chat.deepseek.com` 与 `/share/...` 均只返回约 9KB 的 SPA 空壳（内容由前端 JS 异步加载，抓取工具不执行 JS）。**排除。**
- **只打开页面 + 用户手动粘贴**：作为降级方案保留，但未满足"直接问答"。

## 3. 方案（已定稿）

storage 中转 + 专用 content script，全部在扩展内完成，不经任何服务器：

1. `on-select.js` 点击按钮 → `chrome_storage.set('deepseek_ask', {text, ts})` → `window.open('https://chat.deepseek.com/')`；
2. `src/content_scripts/js/deepseek.js`（仅匹配 `https://chat.deepseek.com/*`）：
   - 启动时 `chrome.storage.sync.get('deepseek_ask')` → 覆盖「新开标签页」场景；
   - `chrome.storage.onChanged` 监听 → 覆盖「DeepSeek 标签页本来就开着（`window.open` 只聚焦、不重跑脚本）」场景；
   - 轮询等待输入框出现（约 10 秒超时）→ 写入文本并派发 `input` 事件；
   - 消费后立即 `remove` 该 key，`ts` 超过 60 秒视为过期。
3. **不自动发送**（默认，用户可自行按回车）。

### 改动文件清单

| 文件 | 改动 |
|---|---|
| `src/content_scripts/js/on-select.html` | 第 3 个 `<section>` 首位加 `<button todo="deepseek_ask">DeepSeek</button>` |
| `src/content_scripts/js/on-select.js` | `create_$elm()` 内新增 `[todo=deepseek_ask]` 点击处理 |
| `src/content_scripts/js/deepseek.js` | **新建**：取文本 + 等输入框 + 填入 |
| `manifest.json` | `content_scripts` 追加 `https://chat.deepseek.com/*` 一条 |

## 4. 进度

### 已完成
- 现状调研：`on-select.js`、`on-select.html`、`manifest.json`、`.build/webpack/{config,utils}.js`、`src/js/lib/chromeApi.js`、`src/background/background.js` 已读并记录证据（见 §2）。
- 方案定稿（见 §3），排除 URL query 预填（用户实测）。
- 落盘 4 个文件（2026-12-06）：
  - `src/content_scripts/js/on-select.html:32` 新增 `<button todo="deepseek_ask">DeepSeek</button>`（第 3 个 section 首位）。
  - `src/content_scripts/js/on-select.js:190-198` 新增 `[todo=deepseek_ask]` 点击处理：`chrome_storage.set('deepseek_ask', {text, ts})` → **同步** `window.open('https://chat.deepseek.com/')`。
  - `src/content_scripts/js/deepseek.js` 新建（约 80 行）：`find_input()` 三级选择器兜底、`fill()`（textarea 用原型 setter + `input` 事件；contenteditable 用 `execCommand('insertText')` 再降级 `textContent`）、`try_fill()` 300ms 轮询最多 ~10s、`consume()` 带 `is_done` 去重与 60s 过期。
  - `manifest.json:300-307` 新增 content_scripts 规则 `https://chat.deepseek.com/*` → `dist/content_scripts/js/deepseek.js`。
- 校验（实测输出）：`node -e JSON.parse(manifest.json)` → `JSON OK, deepseek rules=1`；`node --check deepseek.js` → `deepseek.js syntax OK`。
- 修正一处：`window.open` 原先放在 `chrome_storage.set` 回调里，会脱离用户手势可能被弹窗拦截；已改为先 `set` 再同步 `open`（`on-select.js:195-197`）。
- 需求变更（2026-12-06，用户："我希望一直打开新标签页，而不是使用现存的deepseek"）：
  - `on-select.js:198` 改为 `window.open('https://chat.deepseek.com/', '_blank')`，显式新开标签页；
  - `deepseek.js:67-83` **删除** `chrome.storage.onChanged` 监听（它是"已打开的 DeepSeek 标签页也被填充"的根因），改为新页面加载后 `chrome.storage.sync.get` 轮询取任务（200ms 一轮、最多 10 次 ≈2s，规避 storage 写入与页面加载的竞态）；
  - 校验：`node --check deepseek.js` → `deepseek.js syntax OK`。

### 进行中
- 无（代码已落盘，等用户构建 + 实测反馈）。

### 未做 / 未关闭项
- DeepSeek 输入框真实选择器未验证（当前用 `#chat-input` → `textarea[placeholder]` → `div[contenteditable="true"]` 三级兜底），需用户 F12 提供 `outerHTML` 后可能需要收紧。
- `contenteditable` 走 `document.execCommand('insertText', false, text)` 是否能被 DeepSeek 前端框架接受，**需用户实测**（UI 类验证归用户）。
- 未登录 DeepSeek 时：文本可填入，但发送会跳登录页。
- `manifest.json` 改动后需在 `chrome://extensions` 重载扩展并刷新已打开的 DeepSeek 页（用户侧操作）。

### 下一步（未获授权，需用户指令）
- 若实测填入失败，按用户提供 DOM 调整选择器 / 填入方式。
- 若用户需要「自动回车发送」，在 `deepseek.js` 增加 Enter（`keydown`，`key === 'Enter'`）模拟。

## 5. 变更记录

- 2026-12-06：建档；落盘 4 个文件（见 §3 清单）。存储由「`chrome.storage.local`」改为「项目现成的 `chrome_storage`（sync）」，依据用户说明"选中的文本都很小，不会超过几十个字符"，8KB/项 配额风险不再考虑。

## 6. 追加需求：豆包 / 千问（2026-12-06）

用户：`"现在我想继续添加豆包、千问这两个AI问答按钮，按钮统统加[到]google按钮前面"`

- 站点与域名（实测抓取确认）：
  - 豆包 `https://www.doubao.com/chat/` → 标题「豆包 - 字节跳动旗下 AI 智能助手」
  - 千问 `https://www.qianwen.com/` → 标题「千问-阿里 AI 助手」
- 最终改动（4 处）：
  - `src/content_scripts/js/on-select.html:6-8`：三个 AI 按钮 `data-ai-url="..."`（DeepSeek/豆包/千问）统一放在 `google` 按钮**前面**；原第 3 个 section 里的 DeepSeek 按钮已移除。
  - `src/content_scripts/js/on-select.js:190-200`：把 DeepSeek 专用处理改成通用 `[data-ai-url]` 处理——`chrome_storage.set('ai_ask', {text, ts, host})` → 同步 `window.open(url, '_blank')`。
  - `src/content_scripts/js/ai-ask.js`（新建，通用版，替代 deepseek.js 的职责）：按 `SITE_SELECTORS`（站点专属，目前只有 `chat.deepseek.com → #chat-input`）+ `DEFAULT_SELECTORS`（`textarea[placeholder]` / `div[contenteditable="true"]` / `textarea`）找输入框；`consume()` 增加 `task.host` 校验（忽略 `www.` 前缀差异），避免一个 AI 站的任务被另一个 AI 站消费。
  - `manifest.json:300-308`：规则改为 3 个 matches（`https://chat.deepseek.com/*`、`https://*.doubao.com/*`、`https://*.qianwen.com/*`）→ `dist/content_scripts/js/ai-ask.js`。
- 校验：`node --check ai-ask.js` → `ai-ask.js syntax OK`；`JSON.parse(manifest.json)` → `JSON OK, ai-ask rules=1, matches=[三个域名]`。

### 新增未关闭项
- 已解决（2026-12-06）：`src/content_scripts/js/deepseek.js` 按用户指令「删掉吧」**已删除**；目录内现只有通用的 `ai-ask.js`（实测 `Get-ChildItem` 确认 deepseek.js 不在列表中）。
- 遗留：`dist/content_scripts/js/deepseek.js` 若已构建过会残留（webpack 输出目录，manifest 已不引用），重构建不会自动清除，可手动删或忽略。
## 7. 千问：注入后 placeholder 残留（2026-12-06）

用户反馈：`"千问使用的时候，有点问题，文本注入输入框后，还有placeholder文本也还在，卡在那了"`

- 判断（推断，未验证）：两种典型成因之一
  1. **命中隐藏元素**：页面上有个隐藏的 `textarea`（带 placeholder 属性）作为兜底，可见的是另一个 `contenteditable`，文本被填进了隐藏那个，可见框的占位符自然不动；
  2. **浮层 placeholder**：占位符是独立 div，靠前端状态控制显隐；`execCommand('insertText')` 因光标不在编辑器内**静默失败**（或被 fallback 成 `textContent` 直写），编辑器状态没同步，浮层不消失。
- 已做的加固（`src/content_scripts/js/ai-ask.js`）：
  - 新增 `is_visible()`，`find_input()` 改为 `querySelectorAll` + 可见性过滤，只取真实可见元素；
  - `fill()` 的 contenteditable 分支：先 `range.selectNodeContents(el)` + `collapse(false)` 把光标定位到内容末尾，再 `execCommand('insertText')`，降低静默失败概率。
  - 校验：`node --check ai-ask.js` → `ai-ask.js syntax OK`。
- 未关闭：需用户实测；若仍残留，需用户提供千问输入框区域 `outerHTML`（编辑器 + placeholder 元素），据此把精确选择器写进 `SITE_SELECTORS['www.qianwen.com']`。

### 诊断结果（用户提供的 Console 输出）

```
div[contenteditable="true"] 0 {tag:'DIV', visible:true, placeholder:null,
  html:"<div role=\"textbox\" aria-multiline=\"true\" translate=\"no\" class=\"relative min-h-[24px] w-full whitespace-pre-wrap ...\">"}
```
→ 千问页面上**只有一个候选**：`div[role="textbox"][aria-multiline="true"][contenteditable]`，**没有 textarea**。
→ 结论：成因是第 2 种（浮层 placeholder 由编辑器状态控制），不是填错元素。

### 修复（2026-12-06，第二次）

`ai-ask.js` 的 `fill()` 把 contenteditable 分支改为 `fill_rich()`，三级策略：
1. **先模拟 `paste`**（`new ClipboardEvent('paste', {clipboardData: DataTransfer})`）—— 编辑器用自己的 model 插入，状态同步，浮层 placeholder 才会消失；且划词时剪贴板里已有同样文本，双保险；
2. 250ms 后 `has_text()` 判定没进去 → 定位光标到末尾 + `execCommand('insertText')`；
3. 再 250ms 仍没进去 → `textContent` 直写 + `input` 事件。
- 校验：`node --check ai-ask.js` → `ai-ask.js syntax OK`。
- 风险：若编辑器的 paste 处理器是异步的（>250ms），可能先 paste 成功又叠加一次 execCommand，表现为**文本重复**；若出现，把这个窗口调大即可。

### 结果

- 用户实测确认：「ok 解决了」。千问自动填入 + 占位符正常消失。
- 最终实现（本任务收尾状态）：
  - `src/content_scripts/js/on-select.html:6-8`：DeepSeek / 豆包 / 千问三个 `data-ai-url` 按钮，位于 `google` 之前；
  - `src/content_scripts/js/on-select.js:190-200`：通用 `[data-ai-url]` 处理（写 `ai_ask={text,ts,host}` → `window.open(url,'_blank')`）；
  - `src/content_scripts/js/ai-ask.js`：唯一注入脚本（3 域名共用），可见性过滤找输入框 + paste/execCommand/textContent 三级写入；
  - `manifest.json:300-308`：一条 content_scripts 规则匹配 3 个域名；
  - `src/content_scripts/js/deepseek.js`：已删除。
- 仍未单独验证：豆包（`www.doubao.com`）的填入表现，若异常按 §7 同样流程排查（F12 看候选元素 → 必要时加 `SITE_SELECTORS['www.doubao.com']`）。



