/**
 * AI 划词问答: 接收 on-select 传来的选中文本, 自动填入对应 AI 网页的输入框
 * 支持 chat.deepseek.com / www.doubao.com / www.qianwen.com
 * 不自动发送, 由用户自己按回车
 * Created by j on 26/12/6.
 */

console.log('I am ai-ask.js.');

const KEY = 'ai_ask';
const MAX_AGE = 60 * 1000;   // 超过 1 分钟的任务视为过期

// 站点专属选择器(优先尝试), 都没有再走通用兜底
const SITE_SELECTORS = {
    'chat.deepseek.com': ['#chat-input']
};

const DEFAULT_SELECTORS = [
    'textarea[placeholder]',
    'div[contenteditable="true"]',
    'textarea'
];

let is_done = false;

function is_visible(el) {
    return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
}

// 同名选择器可能命中多个元素(有的站点会藏一个 textarea 做兜底),
// 只取真实可见的那一个, 否则会出现"文本填进了隐藏框, 可见框的占位符还在"
function find_input() {
    let list = (SITE_SELECTORS[location.host] || []).concat(DEFAULT_SELECTORS);
    for (let i = 0; i < list.length; i++) {
        let els = document.querySelectorAll(list[i]);
        for (let j = 0; j < els.length; j++) {
            if (is_visible(els[j])) return els[j];
        }
    }
    return null;
}

function fill(el, text) {
    el.focus();

    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        // 绕开 react 对 value setter 的劫持, 再派发 input 让框架同步状态
        let proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return;
    }

    fill_rich(el, text);
}

function has_text(el, text) {
    let a = (el.textContent || '').replace(/\s+/g, ' ');
    let b = text.replace(/\s+/g, ' ');
    return a.indexOf(b) > -1;
}

// 富文本编辑器(千问/豆包这类 contenteditable):
// 1) 先模拟 paste —— 编辑器用自己的 model 插入, 内部状态同步, 浮层 placeholder 才会消失
//    (划词时 on-select.js 已 execCommand('copy') 把选中文本放进剪贴板, 双保险)
// 2) 文本没进去再退到 execCommand(光标先定位到内容末尾)
// 3) 最后直写 textContent + input 事件(最脏的兜底)
function fill_rich(el, text) {
    try {
        let dt = new DataTransfer();
        dt.setData('text/plain', text);
        el.dispatchEvent(new ClipboardEvent('paste', {
            clipboardData: dt,
            bubbles: true,
            cancelable: true
        }));
    } catch (err) {
        console.warn('ai-ask: 模拟 paste 失败', err);
    }

    setTimeout(function () {
        if (has_text(el, text)) return;

        let range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        let sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('insertText', false, text);

        setTimeout(function () {
            if (has_text(el, text)) return;
            el.textContent = text;
            el.dispatchEvent(new Event('input', { bubbles: true }));
        }, 250);
    }, 250);
}

// 新开的标签页里输入框要等 SPA 渲染, 轮询约 10 秒
function try_fill(text) {
    let times = 0;
    let timer = setInterval(function () {
        let el = find_input();
        if (el) {
            clearInterval(timer);
            setTimeout(function () {
                fill(el, text);
                console.log('ai-ask filled:', location.host, text.length);
            }, 300);
        } else if (++times > 33) {
            clearInterval(timer);
            console.error('ai-ask: 没找到输入框', location.host);
        }
    }, 300);
}

function consume(task) {
    if (is_done || !task || !task.text) return;
    if (Date.now() - task.ts > MAX_AGE) return;
    // 只填点按钮时打开的那个站点(忽略 www. 前缀差异)
    if (task.host && task.host.replace(/^www\./, '') !== location.host.replace(/^www\./, '')) return;
    is_done = true;
    chrome.storage.sync.remove(KEY);
    try_fill(task.text);
}

// 只认"点按钮新开的那一个"标签页:
// 不用 chrome.storage.onChanged, 否则已打开的 AI 页面也会被填上
// storage 写入与页面加载有竞态, 所以 200ms 一轮, 最多等 2 秒
let poll_times = 0;

(function poll_task() {
    chrome.storage.sync.get(KEY, function (res) {
        let task = res && res[KEY];
        if (task && task.text && Date.now() - task.ts <= MAX_AGE && !is_done) {
            consume(task);
            return;
        }
        if (++poll_times < 10) {
            setTimeout(poll_task, 200);
        }
    });
})();
