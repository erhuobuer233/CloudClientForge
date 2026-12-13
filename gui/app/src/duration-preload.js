'use strict';

/**
 * 时长读取用的 preload（只给启动器的隐藏窗口使用）。
 *
 * 云游戏站点的时长接口带签名（sign / grp-box-id 等），签名算法随页面版本变化，
 * 自己去拼容易失效。这里换个思路：让站点自己的页面去请求，我们只在页面里
 * 记录它收到的 JSON，再由主进程从里面找「免费时长 / 付费时长 / 畅玩卡」。
 *
 * 注意：这个窗口只加载官方站点、nodeIntegration=false，不暴露任何 Node 能力。
 */
(() => {
  const cap = (window.__ccfHits = window.__ccfHits || []);
  const MAX = 80;
  const MAX_BODY = 20000;

  const push = (url, body) => {
    try {
      if (cap.length >= MAX) return;
      cap.push({ url: String(url || '').slice(0, 300), body: String(body || '').slice(0, MAX_BODY) });
    } catch (_) {}
  };

  /** 只要 JSON，别的（图片/脚本）不占内存 */
  const isJson = (ct) => /json/i.test(String(ct || ''));

  // ---- fetch ----
  try {
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (...args) {
        const p = origFetch.apply(this, args);
        p.then((res) => {
          try {
            const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
            const ct = res.headers && res.headers.get ? res.headers.get('content-type') : '';
            if (isJson(ct)) {
              res.clone().text().then((t) => push(url, t)).catch(() => {});
            }
          } catch (_) {}
        }).catch(() => {});
        return p;
      };
    }
  } catch (_) {}

  // ---- XMLHttpRequest（axios 默认走这个）----
  try {
    const XHR = window.XMLHttpRequest;
    if (XHR && XHR.prototype) {
      const origOpen = XHR.prototype.open;
      const origSend = XHR.prototype.send;
      XHR.prototype.open = function (method, url, ...rest) {
        this.__ccfUrl = url;
        return origOpen.call(this, method, url, ...rest);
      };
      XHR.prototype.send = function (...args) {
        this.addEventListener('load', () => {
          try {
            if (isJson(this.getResponseHeader('content-type'))) push(this.__ccfUrl, this.responseText);
          } catch (_) {}
        });
        return origSend.apply(this, args);
      };
    }
  } catch (_) {}
})();
