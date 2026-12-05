/*!
 * unblock-copy.js  v1.0.0
 * 作用：解除网页「禁止选中 / 禁止复制 / 禁用右键 / 复制时篡改剪贴板」的限制
 *
 * 用法（三选一）：
 *   ① 临时救急：F12 → Console → 粘贴全部代码 → 回车
 *      （新版 Chrome 控制台第一次粘贴代码会拦，先手动输入 allow pasting 再回车）
 *   ② 长期使用：保存为 .js，用 Tampermonkey 新建脚本引入
 *      必须写 @grant none（让脚本跑在页面主世界），@run-at document-start 效果最好
 *   ③ 浏览器扩展 content_scripts 注入：
 *      "run_at": "document_start", "all_frames": true, "world": "MAIN"
 *      （world: MAIN 是 MV3 才有的字段；MV2 需自己往页面里插 <script> 标签）
 *
 * 说明：本脚本靠「抢在页面之前注册捕获阶段监听器」取胜，注入越早越可靠。
 *
 * 控制台 API（window.__unblockCopy__）：
 *   .rescan()                 重新清理一遍（站点又把限制加回来时用）
 *   .restore()                撤销本脚本的全部改动
 *   .copyPageText(selector)   直接把页面/指定元素的纯文本写进剪贴板，如 .copyPageText('#content')
 *   .designMode(true)         终极兜底：整页变成可编辑，随便选、随便复制
 *   .config                   当前配置（改完要重新粘贴运行才会重建监听器）
 */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  var NS = '__unblockCopy__';

  /* 重复注入时先撤掉旧实例，避免监听器叠加 */
  if (window[NS] && typeof window[NS].restore === 'function') {
    try { window[NS].restore(); } catch (e) { /* ignore */ }
  }

  /* ------------------------------ 配置 ------------------------------ */
  var CFG = {
    /* 在 window 捕获阶段直接掐断传播的事件。
       只 stopImmediatePropagation，不 preventDefault，所以浏览器原生的
       选中 / 右键菜单 / 拖拽行为照常工作，只是页面自己注册的监听器收不到。
       需要的话可以把 'selectionchange' 加进来（能阻止站点在选区变化后清空选区，
       但可能影响在线编辑器的工具栏状态）。 */
    stopEvents: ['selectstart', 'contextmenu', 'dragstart'],

    /* 复制时以真实选区原文为准，覆盖站点塞进剪贴板的「版权尾巴」 */
    rescueCopy: true,

    /* 让 mousedown / mouseup 上的 preventDefault() 失效（文库类站点最常见的禁选手法）
       注意：该项依赖运行在「页面主世界」，控制台粘贴或 @grant none / world:MAIN 才有效 */
    neutralizeMouseDown: true,

    /* 让 Ctrl/Cmd + C、X、A 组合键上的 preventDefault() 失效（不影响输入框） */
    neutralizeCopyShortcut: true,

    /* 清理元素上的内联属性 oncopy / onselectstart / onmousedown ... */
    cleanInlineHandlers: true,

    /* 用 MutationObserver + 定时巡检持续清理动态加回来的限制 */
    watchDom: true,

    /* 调试日志 */
    debug: false
  };

  /* ------------------------------ 常量 ------------------------------ */
  var STYLE_ID = 'unblock-copy-style';
  var STYLE_TEXT = [
    'html body *:not(#unblock-copy-guard),',
    'html,',
    'body {',
    '  -webkit-user-select: text !important;',
    '  -moz-user-select: text !important;',
    '  -ms-user-select: text !important;',
    '  user-select: text !important;',
    '  -webkit-touch-callout: default !important;',
    '  -webkit-user-drag: auto !important;',
    '}',
    '::selection { background: #3297fd !important; color: #fff !important; text-shadow: none !important; }'
  ].join('\n');

  var HANDLER_EVENTS = [
    'copy', 'cut', 'paste', 'contextmenu', 'selectstart', 'select',
    'mousedown', 'mouseup', 'dragstart', 'dragend',
    'keydown', 'keyup', 'keypress', 'beforecopy', 'beforecut', 'beforepaste'
  ];
  var ON_ATTRS = HANDLER_EVENTS.map(function (name) { return 'on' + name; });
  var ON_RE = new RegExp('^(' + ON_ATTRS.join('|') + ')$', 'i');
  var ON_SELECTOR = ON_ATTRS.map(function (attr) { return '[' + attr + ']'; }).join(',');
  var STYLE_SELECTOR = '[style*="user-select"],[style*="-webkit-touch-callout"]';
  var SCAN_SELECTOR = ON_SELECTOR + ',' + STYLE_SELECTOR;

  var SELECT_PROPS = [
    'user-select', '-webkit-user-select', '-moz-user-select',
    '-ms-user-select', '-khtml-user-select', '-webkit-touch-callout'
  ];

  var GUARD_NAMES = [
    'oncopy', 'oncut', 'onpaste', 'oncontextmenu', 'onselectstart', 'onselect',
    'ondragstart', 'onbeforecopy', 'onbeforecut', 'onbeforepaste', 'onmousedown'
  ];

  /* ------------------------------ 状态 ------------------------------ */
  var styleEl = null;
  var installed = [];          /* [target, type, handler, options] */
  var observers = [];
  var timer = null;
  var writing = false;
  var fallbackWriting = false;
  var designModeBackup = null;

  /* ------------------------------ 工具 ------------------------------ */
  function log() {
    if (!CFG.debug) return;
    var args = Array.prototype.slice.call(arguments);
    args.unshift('%c[unblock-copy]', 'color:#0a84ff;font-weight:600');
    console.log.apply(console, args);
  }

  function isEditable(el) {
    if (!el || el.nodeType !== 1) return false;
    var tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return !!el.isContentEditable;
  }

  function ownersList() {
    var list = [window, document];
    if (document.documentElement) list.push(document.documentElement);
    if (document.body) list.push(document.body);
    return list;
  }

  /* -------------------------- 1. 强制可选中 -------------------------- */
  function ensureStyle() {
    var head = document.head || document.documentElement;
    if (!head) return;
    if (!styleEl || !styleEl.isConnected) {
      styleEl = document.getElementById(STYLE_ID) || document.createElement('style');
      styleEl.id = STYLE_ID;
      if (!styleEl.isConnected) head.appendChild(styleEl);
    }
    if (styleEl.textContent !== STYLE_TEXT) styleEl.textContent = STYLE_TEXT;
  }

  /* ------------------------ 2. 清理内联限制 ------------------------ */
  function cleanInlineStyle(el) {
    var style = el.style;
    if (!style || !style.length) return;
    var changed = false;
    for (var i = 0; i < SELECT_PROPS.length; i++) {
      if (style.getPropertyValue(SELECT_PROPS[i])) {
        style.removeProperty(SELECT_PROPS[i]);
        changed = true;
      }
    }
    if (changed) log('清除内联 user-select', el);
  }

  function cleanElement(el) {
    if (!el || el.nodeType !== 1) return;
    if (CFG.cleanInlineHandlers) {
      for (var i = 0; i < ON_ATTRS.length; i++) {
        var attr = ON_ATTRS[i];
        if (el.hasAttribute(attr)) {
          el.removeAttribute(attr);
          log('移除内联事件属性', attr, el);
        }
      }
    }
    cleanInlineStyle(el);
  }

  function scan(root) {
    var host = root || document;
    if (!host.querySelectorAll) return;
    if (host.nodeType === 1) cleanElement(host);
    var nodes = host.querySelectorAll(SCAN_SELECTOR);
    for (var i = 0; i < nodes.length; i++) cleanElement(nodes[i]);
  }

  function scanDocument() {
    if (document.documentElement) cleanElement(document.documentElement);
    scan(document);
  }

  /* ----------------- 3. 接管 window / document 上的 handler ----------------- */
  function guardEventProperty(target, name) {
    if (!target) return;
    try {
      var desc = Object.getOwnPropertyDescriptor(target, name);
      if (desc && desc.get && desc.get.__unblockCopyGuard) return;
      var getter = function () { return null; };
      getter.__unblockCopyGuard = true;
      Object.defineProperty(target, name, {
        configurable: true,
        enumerable: false,
        get: getter,
        set: function () { log('拦截 handler 赋值', name); }
      });
    } catch (e) { /* 某些宿主不允许覆写，交给定时巡检 */ }
  }

  function guardOwners() {
    if (!CFG.cleanInlineHandlers) return;
    var owners = ownersList();
    for (var i = 0; i < owners.length; i++) {
      for (var j = 0; j < GUARD_NAMES.length; j++) {
        guardEventProperty(owners[i], GUARD_NAMES[j]);
      }
    }
  }

  function clearOwnHandlers() {
    var owners = ownersList();
    for (var i = 0; i < owners.length; i++) {
      var owner = owners[i];
      for (var j = 0; j < GUARD_NAMES.length; j++) {
        var name = GUARD_NAMES[j];
        try {
          var desc = Object.getOwnPropertyDescriptor(owner, name);
          if (desc && desc.get && desc.get.__unblockCopyGuard) continue;
          if (typeof owner[name] !== 'function') continue;
          if (name === 'onmousedown' && !CFG.neutralizeMouseDown) continue;
          owner[name] = null;
          log('清除宿主上的 handler', name, owner);
        } catch (e) { /* ignore */ }
      }
    }
  }

  /* ------------------- 4. 捕获阶段掐断页面的限制监听器 ------------------- */
  function stopHandler(e) {
    /* 只阻断传播，不 preventDefault：原生选中/右键/复制/拖拽照常 */
    e.stopImmediatePropagation();
    log('掐断事件传播', e.type, e.target);
  }

  function installStopListeners() {
    for (var i = 0; i < CFG.stopEvents.length; i++) {
      var type = CFG.stopEvents[i];
      window.addEventListener(type, stopHandler, { capture: true, passive: false });
      installed.push([window, type, stopHandler, true]);
    }
  }

  /* ---------------- 5. 复制时以真实选区覆盖剪贴板内容 ---------------- */
  function selectionText() {
    var text = '';
    try {
      var sel = window.getSelection ? window.getSelection() : null;
      if (sel) text = String(sel.toString() || '');
    } catch (e) { /* ignore */ }
    if (text) return text;
    try {
      var el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') &&
          typeof el.selectionStart === 'number' && el.selectionStart !== el.selectionEnd) {
        return String(el.value).slice(el.selectionStart, el.selectionEnd);
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  function fallbackCopy(text) {
    if (fallbackWriting) return;
    fallbackWriting = true;
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', 'readonly');
      area.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
      (document.body || document.documentElement).appendChild(area);
      area.select();
      try { document.execCommand('copy'); } catch (e) { log('execCommand 失败', e); }
      if (area.parentNode) area.parentNode.removeChild(area);
    } finally {
      fallbackWriting = false;
    }
  }

  function writeClipboard(text) {
    if (writing || !text) return;
    writing = true;
    var done = function () { writing = false; };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () {
          fallbackCopy(text);
          done();
        });
      } else {
        fallbackCopy(text);
        done();
      }
    } catch (e) {
      done();
    }
  }

  function copyHandler(e) {
    var text = selectionText();
    if (!text) return;
    if (e.defaultPrevented) {
      /* 站点已经取消复制：绕过 clipboardData，直接写系统剪贴板 */
      writeClipboard(text);
      log('复制被站点取消，已手动写入剪贴板');
      return;
    }
    try {
      /* 冒泡阶段最后执行：用选区原文覆盖站点塞进来的内容 */
      if (e.clipboardData) e.clipboardData.setData('text/plain', text);
      log('已用选区原文覆盖剪贴板');
    } catch (err) { /* ignore */ }
  }

  function installCopyRescue() {
    if (!CFG.rescueCopy) return;
    window.addEventListener('copy', copyHandler, false);
    window.addEventListener('cut', copyHandler, false);
    installed.push([window, 'copy', copyHandler, false]);
    installed.push([window, 'cut', copyHandler, false]);
  }

  /* --------- 6. 让事件对象上的 preventDefault 变成空函数（主世界有效） --------- */
  function neutralizeEvent(e) {
    try {
      Object.defineProperty(e, 'preventDefault', {
        configurable: true,
        value: function () { log('忽略页面的 preventDefault', e.type); }
      });
    } catch (err) { /* ignore */ }
    try {
      Object.defineProperty(e, 'returnValue', {
        configurable: true,
        get: function () { return true; },
        set: function () { /* ignore */ }
      });
    } catch (err) { /* ignore */ }
  }

  function installMouseHack() {
    if (!CFG.neutralizeMouseDown) return;
    var handler = function (e) {
      if (isEditable(e.target)) return;
      neutralizeEvent(e);
    };
    window.addEventListener('mousedown', handler, { capture: true, passive: false });
    window.addEventListener('mouseup', handler, { capture: true, passive: false });
    installed.push([window, 'mousedown', handler, true]);
    installed.push([window, 'mouseup', handler, true]);
  }

  function installShortcutHack() {
    if (!CFG.neutralizeCopyShortcut) return;
    var handler = function (e) {
      if (isEditable(e.target)) return;
      var key = String(e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (key === 'c' || key === 'x' || key === 'a')) {
        neutralizeEvent(e);
      }
    };
    window.addEventListener('keydown', handler, { capture: true, passive: false });
    installed.push([window, 'keydown', handler, true]);
  }

  /* -------------------- 7. 持续观察 DOM，限制一加就清 -------------------- */
  function installObserver() {
    if (!window.MutationObserver) return;
    var filter = ON_ATTRS.concat(['style']);
    var observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var record = records[i];
        if (record.type === 'attributes') {
          var target = record.target;
          if (!target || target.nodeType !== 1) continue;
          if (record.attributeName === 'style') {
            cleanInlineStyle(target);
          } else if (record.attributeName && ON_RE.test(record.attributeName) &&
                     target.hasAttribute(record.attributeName)) {
            target.removeAttribute(record.attributeName);
            log('移除动态内联事件属性', record.attributeName, target);
          }
        } else if (record.type === 'childList' && record.addedNodes) {
          for (var j = 0; j < record.addedNodes.length; j++) {
            var node = record.addedNodes[j];
            if (!node || node.nodeType !== 1) continue;
            cleanElement(node);
            if (node.childElementCount) scan(node);
          }
        }
      }
      ensureStyle();
    });
    var observe = function () {
      if (!document.documentElement) return false;
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: filter
      });
      return true;
    };
    if (!observe()) {
      document.addEventListener('DOMContentLoaded', observe, { once: true });
    }
    observers.push(observer);
  }

  /* ------------------------------ API ------------------------------ */
  function rescan() {
    ensureStyle();
    scanDocument();
    guardOwners();
    clearOwnHandlers();
    log('已重新清理');
  }

  function restore() {
    for (var i = 0; i < installed.length; i++) {
      var item = installed[i];
      try { item[0].removeEventListener(item[1], item[2], item[3]); } catch (e) { /* ignore */ }
    }
    installed.length = 0;

    for (var k = 0; k < observers.length; k++) {
      try { observers[k].disconnect(); } catch (e) { /* ignore */ }
    }
    observers.length = 0;

    if (timer) { clearInterval(timer); timer = null; }

    if (designModeBackup !== null) {
      try { document.designMode = designModeBackup; } catch (e) { /* ignore */ }
      designModeBackup = null;
    }

    /* 撤掉我们定义的 getter，原型上的原生属性会自动恢复 */
    var owners = [window, document];
    for (var m = 0; m < owners.length; m++) {
      for (var n = 0; n < GUARD_NAMES.length; n++) {
        try {
          var desc = Object.getOwnPropertyDescriptor(owners[m], GUARD_NAMES[n]);
          if (desc && desc.get && desc.get.__unblockCopyGuard) delete owners[m][GUARD_NAMES[n]];
        } catch (e) { /* ignore */ }
      }
    }

    if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
    styleEl = null;

    try { delete window[NS]; } catch (e) { /* ignore */ }
    log('已撤销全部改动');
  }

  function copyPageText(selector) {
    var root = selector ? document.querySelector(selector)
                        : (document.body || document.documentElement);
    var text = root ? String(root.innerText || root.textContent || '') : '';
    text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) return Promise.reject(new Error('[unblock-copy] 页面上没找到可提取的文本'));
    return new Promise(function (resolve, reject) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(
            function () { resolve(text); },
            function () { fallbackCopy(text); resolve(text); }
          );
        } else {
          fallbackCopy(text);
          resolve(text);
        }
      } catch (e) {
        reject(e);
      }
    });
  }

  function designMode(on) {
    if (designModeBackup === null) designModeBackup = document.designMode;
    var next = on === undefined ? true : !!on;
    document.designMode = next ? 'on' : 'off';
    log('designMode ->', next ? 'on' : 'off');
    return next;
  }

  /* ------------------------------ 启动 ------------------------------ */
  function onReady() {
    ensureStyle();
    scanDocument();
    guardOwners();
  }

  function init() {
    ensureStyle();
    scanDocument();
    guardOwners();
    clearOwnHandlers();
    installStopListeners();
    installCopyRescue();
    installMouseHack();
    installShortcutHack();
    if (CFG.watchDom) {
      installObserver();
      timer = setInterval(function () {
        if (document.documentElement) {
          ensureStyle();
          clearOwnHandlers();
        }
      }, 1000);
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onReady, { once: true });
      window.addEventListener('load', onReady, { once: true });
    } else {
      onReady();
    }
    log('已启用 v' + VERSION, CFG);
  }

  window[NS] = {
    version: VERSION,
    config: CFG,
    rescan: rescan,
    restore: restore,
    copyPageText: copyPageText,
    designMode: designMode
  };

  init();
})();
