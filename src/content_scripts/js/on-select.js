/*!
 * Created by j on 18/9/19.
 */


import $ from 'jquery';

import { chrome_storage, chrome_tabs } from '../../js/lib/chromeApi';
import utils from '../../js/lib/utils';

import onSelectHtml from './on-select.html';
//import { call } from 'file-loader';

console.log('I am on-select.js.');

//const shandyHost = 'https://localhost:3301';
const shandyHost = 'http://127.0.0.1:3300';
const $doc = $(document);

let urlKey = utils.createUrlKey();
let noteTag = '';
let isEnableContextMenu = true;
let QUERY = '';

chrome_storage.get(`noteTag.${urlKey}`, function (val) {
    noteTag = val;
});

chrome_storage.get(`isEnableContextMenu.${urlKey}`, function (val) {
    isEnableContextMenu = val;
    console.log('isEnableContextMenu', val);
});

function cancelContextmenu(e) {
    console.log('on click and scroll to hide contextMenu');
    contextMenu.is_show && contextMenu.hide();
    $doc.off('', cancelContextmenu);
}

// 选择文本后 自定义菜单
const contextMenu = {
    is_show: false,
    query: '',
    $elm: null,
    width: 0,
    height: 0,
    on_select_view: onSelectHtml,
    render: function (view_name) {
        this.$elm.html(this[view_name]);
    },
    create_$elm: function () {
        let that = this;
        let $elm = this.$elm = $('<div id="crx_jhandy_oncontextmenu"></div>').appendTo(document.body);

        // 交易逻辑记录
        $elm.on('click', '[todo=mark_stock_logic]', function (e) {
            let text = that.query;
            let tag = '';
            if (noteTag) {
                tag = `${noteTag}`;
            } else {
                //tag = prompt('添加author:') || '';
                if (tag) {
                    let key = `noteTag.${btoa(location.href).substr(-17)}`;
                    noteTag = tag;
                    chrome_storage.set(key, noteTag);
                }
                tag = tag && `${tag}`;
            }

            let data = { text: `${text}`, type: '', author: tag, source: { url: location.href, title: $('title').text() } };
            // ajax 因为chrome安全协议改变，已经不能使用
            // $.ajax({
            //     url: `${shandyHost}/stock/logic`,
            //     type: 'post',
            //     data: { text: `${text}`, type: '', author: tag, source: { url: location.href, title: $('title').text() } }
            // }).done(function (msg) {
            //     chrome.runtime.sendMessage({ todo: 'notify', duration: 4, title: '', msg: '交易逻辑标记 OK!' });
            // }).fail(function (err) {
            //     console.error(err);
            //     alert('交易逻辑标记出错.');
            // });
            let callback = function(response) {
                console.log(response);
            };            
            chrome.runtime.sendMessage({event: 'mark_stock_logic', todo: 'mark_stock_logic', url: 'http://127.0.0.1:3300/*', title: '交易逻辑标记', data: data}, callback);
        });
        
        // 财经资讯标记
        $elm.on('click', '[todo=mark_news]', function (e) {
            let data = { text: that.query, date: (new Date).toLocaleDateString() };
            // $.ajax({
            //     url: `${shandyHost}/stock/news`,
            //     type: 'post',
            //     data: { text: that.query, date: (new Date).toLocaleDateString() }
            // }).done(function (msg) {
            //     chrome.runtime.sendMessage({ todo: 'notify', duration: 4, title: '', msg: '资讯标记 OK!' });
            // }).fail(function (err) {
            //     console.error(err);
            //     alert('财经资讯标记出错.');
            // }
            // );
            let callback = function(response) {
                console.log(response);
            };
            chrome.runtime.sendMessage({event: 'mark_news', todo: 'mark_news', url: 'http://127.0.0.1:3300/*', title: '交易逻辑标记', data: data}, callback);
        });

        // 笔记标记
        $elm.on('click', '[todo=mark_note]', function (e) {
            // $.ajax({
            //     url: `${shandyHost}/note`,
            //     type: 'post',
            //     data: { text: that.query, type: '' }
            // }).done(function (msg) {
            //     chrome.runtime.sendMessage({ todo: 'notify', duration: 4, title: '', msg: '笔记标记 OK!' });
            // }).fail(function (err) {
            //     console.error(err);
            //     alert('笔记标记出错.');
            // }
            // );
            let callback = function(response) {
                console.log(response);
            };
            chrome.runtime.sendMessage({event: 'mark_note', todo: 'mark_note', url: 'http://127.0.0.1:3300/*', title: '笔记标记', data: { text: that.query, type: '' }}, callback);
        });

        // 笔记标记2
        $elm.on('click', '[todo=mark_note2]', function (e) {
            // $.ajax({
            //     url: `${shandyHost}/note2`,
            //     type: 'post',
            //     data: { text: that.query, type: '' }
            // }).done(function (msg) {
            //     chrome.runtime.sendMessage({ todo: 'notify', duration: 4, title: '', msg: '笔记标记 OK!' });
            // }).fail(function (err) {
            //     console.error(err);
            //     alert('笔记标记出错.');
            // }
            // );
            let callback = function(response) {
                console.log(response);
            };
            chrome.runtime.sendMessage({event: 'mark_note2', todo: 'mark_note2', url: 'http://127.0.0.1:3300/*', title: '笔记标记', data: { text: that.query, type: '' }}, callback);
        });

        // 添加股票资料链接
        $elm.on('click', '[todo=mark_stock_link]', function (e) {
            chrome.runtime.sendMessage({ todo: 'get_global' }, function (response) {
                let code = response.code;
                if (!code) {
                    console.error(response);
                    return alert('没有code.');
                }
                $.ajax({
                    url: `${shandyHost}/stock/c/${code}`,
                    type: 'post',
                    data: {
                        '链接': location.href
                    }
                }).done(function (msg) {
                    let name = msg['名称'];
                    chrome.runtime.sendMessage({ todo: 'notify', duration: 4, title: '', msg: `${name} 链接标记 OK!` });
                }).fail(function (err) {
                    console.error(err);
                    alert('个股链接标记出错.详情查看控制台.');
                });
            });
        });

        // 在通达信中查看该股
        $elm.on('click', '[todo=view_in_tdx]', function (e) {
            chrome.runtime.sendMessage({ event: 'view_in_tdx', code: that.query });
        });


        // 以选择的文本转到特定url
        $elm.on('click', '[data-url]', function (e) {
            let url = this.dataset.url;
            console.log(that.query, QUERY);
            url = url.replace('*', encodeURIComponent(that.query || QUERY));
            window.open(url);
        });

        // 滚动到页面顶部
        $elm.on('click', '[todo=back_top]', function (e) {
            $('body,html').scrollTop(0); //animate({scrollTop:0},100);
        });

        // AI 问答: 把选中的文本带到对应 AI 网页 (deepseek / 豆包 / 千问)
        // 文本经 storage 中转, 由 content_scripts/js/ai-ask.js 填入输入框
        $elm.on('click', '[data-ai-url]', function (e) {
            let url = this.dataset.aiUrl;
            let text = that.query || QUERY;
            if (!url || !text) return;
            chrome_storage.set('ai_ask', { text: text, ts: Date.now(), host: new URL(url).host });
            // 必须同步打开, 放进 storage 回调里会脱离用户手势, 可能被弹窗拦截
            // _blank: 始终新开标签页, 不复用已打开的 AI 页面
            window.open(url, '_blank');
        });

        //
        $elm.on('click', (e) => {
            setTimeout(() => {
                contextMenu.hide();
                window.getSelection().empty();
            }, 100);
            return false;
        });
    },
    set_position: function (x, y, offset) {
        offset = offset || 15;
        let $win = $(window);
        let $elm = this.$elm;
        let w = $elm.width();
        let h = $elm.height();
        let vw = $win.width();
        let vh = $win.height();
        if (x + w - vw > 0) {
            x = x - w - offset;
        }
        if (y + h - vh > 0) {
            y = y - h - offset;
        }
        this.$elm.css({ 'left': x + offset, 'top': y + offset }).show();
    },
    show: function (query, x, y, offset) {
        this.is_show = true;
        this.query = query;
        this.set_position(x, y, offset);
        console.log(query, this.query);
        setTimeout(function () {
            contextMenu.hide();
        }, 13 * 1000);
    },
    hide: function () {
        this.$elm.hide();
        //this.query = '';
        contextMenu.is_show = false;
    },
    init: function () {
        this.create_$elm();
        this.width = this.$elm.width();
        this.height = this.$elm.height();
        $(document).on('mouseup', function (e) {
            //console.log(e.target, e);
            if (isEnableContextMenu === false) return;  // 如果当前页面右键菜单禁用，不做操作
            $doc.off('click scroll contextmenu', cancelContextmenu);
            let selection = window.getSelection();
            if (selection.isCollapsed) return contextMenu.hide();
            let query = window.getSelection().toString().trim();
            query = $.trim(query);
            query = query.replace(/^\s+$/img, '');
            console.log('selection is:', query, query.length, window.getSelection());
            if (!query.length) return contextMenu.hide();
            if (query === contextMenu.query && contextMenu.is_show) return;
            QUERY = query;
            document.execCommand('copy');
            contextMenu.render('on_select_view');
            contextMenu.show(query, e.clientX, e.clientY);
            setTimeout(() => {
                $doc.on('click scroll contextmenu', cancelContextmenu);
            }, 1000)
        }).on('contextmenu', function (e) {
            //cm.render('oncontextmenu_view');
            //cm.show('', e.clientX, e.clientY, -150);
        });
    }
};


contextMenu.init();

// 新代码（V3）
// 接收popup发过来的消息，是否开启右键菜单
chrome.runtime.onMessage.addListener(function (request, sender, sendResponse) {
    console.info('isEnableContextMenu', request);
    if (request.name === 'isEnableContextMenu') {
        isEnableContextMenu = request.isEnableContextMenu;
        console.log(isEnableContextMenu);
    }

    if (request.name === 'setNoteTag') {
        noteTag = request.noteTag;
    }
    sendResponse({ data: "Response from background" });
});



// 旧代码（V2，已废弃）
// 接收popup发过来的消息，是否开启右键菜单
// chrome.extension.onRequest.addListener(
//     function (request, sender, sendResponse) {
//         console.log(111,request);
//         //console.info('isEnableContextMenu', request);
//         if (request.name === 'isEnableContextMenu') {
//             isEnableContextMenu = request.isEnableContextMenu;
//             console.log(isEnableContextMenu);
//         }

//         if (request.name === 'setNoteTag') {
//             noteTag = request.noteTag;
//         }

//     }
// );



