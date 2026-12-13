'use strict';

/**
 * 独立启动器窗口的逻辑：只管列表 + 主题 + 跳回主界面。
 * 列表本身来自 clients-view.js（和主窗口共用同一份实现）。
 */
(function () {
  const host = document.getElementById('window');
  const listEl = document.getElementById('clientList');
  const emptyEl = document.getElementById('clientEmpty');
  const subEl = document.getElementById('launcherSub');
  const btnRefresh = document.getElementById('btnRefreshClients');
  const btnTheme = document.getElementById('btnTheme');
  const btnMain = document.getElementById('btnMain');
  const btnClose = document.getElementById('btnClose');
  const btnMin = document.getElementById('btnMin');
  const btnOpenMain = document.getElementById('btnOpenMain');
  const verText = document.getElementById('verText');
  const updateText = document.getElementById('updateText');
  const btnCheckUpdate = document.getElementById('btnCheckUpdate');
  const btnSignAll = document.getElementById('btnSignAll');
  const btnSignSettings = document.getElementById('btnSignSettings');
  const btnUpdateAll = document.getElementById('btnUpdateAll');
  const btnCleanCache = document.getElementById('btnCleanCache');
  const btnUpdateNow = document.getElementById('btnUpdateNow');

  let theme = 'dark';

  function setTheme(t) {
    theme = t === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    if (btnTheme) {
      btnTheme.textContent = theme === 'dark' ? '☀' : '☾';
      btnTheme.title = theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
    }
  }

  const view = window.CloudClientsView.mount({
    hostEl: host,
    listEl,
    emptyEl,
    subEl,
    isClaimEnabled,

    onRefreshed: (items) => {
      if (!btnSignAll) return;
      const any = (items || []).some((it) => isClaimEnabled(it));
      btnSignAll.classList.toggle('hidden', !any);
    },
  });

  if (btnRefresh) btnRefresh.addEventListener('click', () => view.refresh(true));
  if (btnMain) btnMain.addEventListener('click', () => window.forgeGui.openMain());
  if (btnOpenMain) btnOpenMain.addEventListener('click', () => window.forgeGui.openMain());
  if (btnClose) btnClose.addEventListener('click', () => window.close());
  if (btnMin) btnMin.addEventListener('click', () => window.forgeGui.minimize());

  if (btnTheme) {
    btnTheme.addEventListener('click', async () => {
      setTheme(theme === 'dark' ? 'light' : 'dark');
      try {
        const s = (await window.forgeGui.settings()) || {};
        s.theme = theme;
        window.forgeGui.saveSettings(s);
      } catch (_) {}
    });
  }

  let updateUrl = null;
  let latestInfo = null;
  let updating = false;

  async function checkUpdate() {
    if (!updateText) return;
    updateText.classList.remove('new');
    updateText.textContent = '检查更新中…';
    if (btnCheckUpdate) btnCheckUpdate.disabled = true;
    try {
      const res = await window.forgeGui.checkUpdate();
      if (res && res.ok) {
        if (verText) verText.textContent = 'v' + res.current;
        if (res.newer) {
          updateUrl = res.url;
          latestInfo = res;
          updateText.textContent = '发现新版本 v' + res.latest;
          updateText.classList.add('new');
          updateText.title = res.url;
          if (btnUpdateNow && res.zipUrl) {
            btnUpdateNow.classList.remove('hidden');
            btnUpdateNow.textContent = '立即更新';
          }
        } else {
          updateText.textContent = '已是最新版本';
          updateUrl = null;
          latestInfo = null;
          if (btnUpdateNow) btnUpdateNow.classList.add('hidden');
        }
      } else {
        updateText.textContent = '暂时无法检查更新';
        updateUrl = null;
      }
    } catch (_) {
      updateText.textContent = '暂时无法检查更新';
    } finally {
      if (btnCheckUpdate) btnCheckUpdate.disabled = false;
    }
  }

  if (btnCheckUpdate) btnCheckUpdate.addEventListener('click', () => checkUpdate());
  if (updateText) {
    updateText.addEventListener('click', () => {
      if (updateUrl) window.forgeGui.openExternal(updateUrl);
    });
  }

  // ---------------- 一键签到（在「签到设置」里勾选参与的客户端）
  let savedSettings = {};

  function claimsMap() {
    const m = savedSettings && savedSettings.claims;
    return m && typeof m === 'object' ? m : {};
  }

  function isClaimEnabled(item) {
    return !!claimsMap()[item.host];
  }

  async function reloadSettings() {
    try {
      savedSettings = (await window.forgeGui.settings()) || {};
    } catch (_) {
      savedSettings = {};
    }
  }

  async function setClaimHosts(hosts) {
    await reloadSettings();
    const m = {};
    for (const h of hosts || []) m[h] = true;
    savedSettings.claims = m;
    try {
      await window.forgeGui.saveSettings(savedSettings);
    } catch (_) {}
    view.refresh();
  }

  let signing = false;

  async function openSignSettings() {
    await reloadSettings();
    let clients = [];
    try {
      const res = await window.forgeGui.listClients();
      clients = Array.isArray(res) ? res : (res && res.items) || [];
    } catch (_) {}
    if (!clients.length) {
      alert('还没有任何客户端');
      return;
    }
    const checked = claimsMap();
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="dialog" role="dialog" aria-modal="true">
        <div class="dialog-title">签到设置</div>
        <div class="dialog-body">勾选需要「一键签到」的客户端（打开页面即可自动签到，不会弹窗）。</div>
        <div class="cache-list"></div>
        <div class="dialog-actions">
          <button class="mini-btn" data-act="cancel" type="button">取消</button>
          <button class="mini-btn strong" data-act="ok" type="button">保存</button>
        </div>
      </div>`;
    const listEl = overlay.querySelector('.cache-list');
    for (const item of clients) {
      const row = document.createElement('label');
      row.className = 'cache-item';
      row.innerHTML = '<input type="checkbox" /><span class="cache-name"></span><span class="cache-size"></span>';
      const cb = row.querySelector('input');
      cb.checked = !!checked[item.host];
      cb.dataset.host = item.host;
      row.querySelector('.cache-name').textContent = item.name || item.host;
      row.querySelector('.cache-size').textContent = item.host;
      listEl.appendChild(row);
    }
    const close = () => {
      overlay.classList.remove('show');
      setTimeout(() => overlay.remove(), 160);
    };
    overlay.addEventListener('click', async (e) => {
      const act = e.target && e.target.dataset && e.target.dataset.act;
      if (e.target === overlay) return close();
      if (act === 'cancel') return close();
      if (act === 'ok') {
        const hosts = [...listEl.querySelectorAll('input[type=checkbox]')]
          .filter((c) => c.checked)
          .map((c) => c.dataset.host);
        await setClaimHosts(hosts);
        close();
        view.refresh();
      }
    });
    document.getElementById('window').appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('show'));
  }

  async function updateAll() {
    if (btnUpdateAll) {
      btnUpdateAll.disabled = true;
      btnUpdateAll.textContent = '排队中…';
    }
    try {
      const r = await view.updateAll();
      const n = r && typeof r === 'object' ? r.queued : r || 0;
      const manual = r && typeof r === 'object' ? r.manual || 0 : 0;
      if (btnUpdateAll) {
        if (manual) btnUpdateAll.textContent = '需手动更新 ' + manual + ' 个';
        else btnUpdateAll.textContent = n ? '已排队 ' + n + ' 个' : '全部已是最新';
      }
    } finally {
      setTimeout(() => {
        if (btnUpdateAll) {
          btnUpdateAll.disabled = false;
          btnUpdateAll.textContent = '一键更新';
        }
      }, 2500);
    }
  }
  async function signAll() {
    if (signing) return;
    await reloadSettings();
    let clients = [];
    try {
      const res = await window.forgeGui.listClients();
      clients = Array.isArray(res) ? res : (res && res.items) || [];
    } catch (_) {}
    const targets = clients.filter(isClaimEnabled);
    if (!targets.length) return;

    signing = true;
    if (btnSignAll) {
      btnSignAll.disabled = true;
      btnSignAll.textContent = '签到中…';
    }
    let done = 0;
    const unsub = window.forgeGui.onClaimProgress((p) => {
      if (!p) return;
      if (p.stage === 'done' || p.stage === 'fail') {
        done += 1;
        if (btnSignAll) btnSignAll.textContent = '签到中 ' + done + '/' + targets.length;
      }
    });
    try {
      const res = await window.forgeGui.claimRun(targets.map((c) => c.exePath));
      const results = (res && res.results) || [];
      const okCount = results.filter((r) => r.ok).length;
      const failed = results.filter((r) => !r.ok);
      if (failed.length) {
        alert('签到完成：成功 ' + okCount + ' / ' + results.length + '\n\n失败：' + failed.map((r) => (r.name || '?') + '（' + (r.error || '未知') + '）').join('\n'));
      }
    } catch (err) {
      alert('签到失败：' + ((err && err.message) || '未知错误'));
    } finally {
      if (typeof unsub === 'function') unsub();
      signing = false;
      if (btnSignAll) {
        btnSignAll.disabled = false;
        btnSignAll.textContent = '一键签到';
      }
    }
  }

  // ---------------- 运行缓存
  function fmtCacheSize(n) {
    if (n > 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB';
    return Math.max(1, Math.round(n / 1024 / 1024)) + ' MB';
  }

  async function openCacheDialog() {
    const res = await window.forgeGui.listCaches();
    if (!res || !res.ok) {
      alert('读取缓存目录失败：' + ((res && res.error) || '未知错误'));
      return;
    }
    const items = res.items || [];
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="dialog" role="dialog" aria-modal="true">
        <div class="dialog-title">清理运行缓存</div>
        <div class="dialog-body">单文件 exe 会把运行环境解包到这些目录（每个约 300 MB）。删除后下次启动会重新解包（约 4 秒），登录状态不会受影响。</div>
        <div class="cache-list"></div>
        <div class="dialog-actions">
          <button class="mini-btn" data-act="cancel" type="button">关闭</button>
          <button class="mini-btn danger-solid" data-act="ok" type="button">删除选中</button>
        </div>
      </div>`;
    const listEl = overlay.querySelector('.cache-list');
    if (!items.length) {
      listEl.innerHTML = '<div class="cache-empty">没有找到任何缓存目录</div>';
    }
    for (const it of items) {
      const row = document.createElement('label');
      row.className = 'cache-item';
      row.innerHTML = `<input type="checkbox" value="" /><span class="cache-name"></span><span class="cache-size"></span>`;
      row.querySelector('input').checked = true;
      row.querySelector('input').dataset.path = it.path;
      row.querySelector('.cache-name').textContent = it.name;
      row.querySelector('.cache-size').textContent = fmtCacheSize(it.size);
      listEl.appendChild(row);
    }
    const close = () => {
      overlay.classList.remove('show');
      setTimeout(() => overlay.remove(), 160);
    };
    overlay.addEventListener('click', async (e) => {
      const act = e.target && e.target.dataset && e.target.dataset.act;
      if (e.target === overlay) return close();
      if (act === 'cancel') return close();
      if (act === 'ok') {
        const paths = [...listEl.querySelectorAll('input[type=checkbox]')]
          .filter((c) => c.checked)
          .map((c) => c.dataset.path);
        if (!paths.length) return close();
        const r = await window.forgeGui.deleteCaches(paths);
        const failed = ((r && r.results) || []).filter((x) => !x.ok);
        if (failed.length) alert('部分目录没能删除（可能正在运行）：\n' + failed.map((f) => f.path + '\n  ' + (f.error || '')).join('\n'));
        close();
      }
    });
    document.getElementById('window').appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('show'));
  }

  if (btnSignAll) btnSignAll.addEventListener('click', () => signAll());
  function fmtMB(n) {
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  async function startUpdate() {
    if (updating || !latestInfo) return;
    updating = true;
    if (btnUpdateNow) {
      btnUpdateNow.disabled = true;
      btnUpdateNow.textContent = '更新中…';
    }
    const overlay = document.createElement('div');
    overlay.className = 'overlay show';
    overlay.innerHTML = `
      <div class="dialog" role="dialog" aria-modal="true">
        <div class="dialog-title">正在更新到 v${latestInfo.latest}</div>
        <div class="dialog-body update-hint">下载中…</div>
        <div class="update-bar"><div class="update-bar-fill" style="width:0%"></div></div>
        <div class="dialog-sub">下载会跟随系统代理；如果太慢，可以「打开发布页」手动下载 zip。</div>
        <div class="dialog-actions">
          <button class="mini-btn ghost" data-act="release" type="button" title="打开 GitHub Release 页面，可以手动下载 zip">打开发布页</button>
          <button class="mini-btn" data-act="close" type="button">取消下载</button>
        </div>
      </div>`;
    const hint = overlay.querySelector('.update-hint');
    const fill = overlay.querySelector('.update-bar-fill');
    const closeBtn = overlay.querySelector('[data-act=close]');
    const releaseBtn = overlay.querySelector('[data-act=release]');

    let stage = 'download';
    let cancelRequested = false;
    let lastBytes = 0;
    let lastSampleAt = Date.now();

    const hideOverlay = () => {
      overlay.classList.remove('show');
      setTimeout(() => overlay.remove(), 160);
    };

    // 以前更新进行中点「关闭」完全没反应。现在随时能收起浮层；
    // 下载阶段点「取消下载」还会真的中止请求，后面阶段只是把窗口收起来。
    if (releaseBtn) {
      releaseBtn.addEventListener('click', () => {
        if (latestInfo && latestInfo.url) window.forgeGui.openExternal(latestInfo.url);
      });
    }
    closeBtn.addEventListener('click', async () => {
      if (stage === 'download') {
        cancelRequested = true;
        closeBtn.disabled = true;
        closeBtn.textContent = '正在取消…';
        try {
          await window.forgeGui.cancelUpdate();
        } catch (_) {}
      }
      hideOverlay();
    });

    document.getElementById('window').appendChild(overlay);

    const unsub = window.forgeGui.onUpdateProgress((p) => {
      if (!p) return;
      if (p.stage) stage = p.stage;
      const stageText = {
        download: '下载中',
        verify: '校验 SHA256',
        extract: '解压',
        apply: '覆盖文件',
        done: '完成，即将重启',
      }[p.stage] || p.stage;
      if (stage !== 'download') {
        closeBtn.disabled = false;
        closeBtn.textContent = '关闭';
      }
      if (p.stage === 'download' && p.total) {
        const now = Date.now();
        const dt = (now - lastSampleAt) / 1000;
        let speedText = '';
        if (dt >= 0.5 && p.got >= lastBytes) {
          speedText = ' · ' + ((p.got - lastBytes) / dt / 1024 / 1024).toFixed(1) + ' MB/s';
          lastBytes = p.got;
          lastSampleAt = now;
        }
        hint.textContent = stageText + ' ' + fmtMB(p.got) + ' / ' + fmtMB(p.total) + speedText;
      } else {
        hint.textContent = stageText + (p.percent ? ' ' + p.percent + '%' : '…');
      }
      fill.style.width = (p.percent || 0) + '%';
    });

    try {
      const res = await window.forgeGui.updateRun(latestInfo);
      if (res && res.canceled) {
        updating = false;
        view.toast('已取消更新');
        if (btnUpdateNow) {
          btnUpdateNow.disabled = false;
          btnUpdateNow.textContent = '立即更新';
        }
        return;
      }
      if (!res || !res.ok) {
        hint.textContent = '更新失败：' + ((res && res.error) || '未知错误');
        fill.style.background = '#f87171';
        updating = false;
        if (btnUpdateNow) {
          btnUpdateNow.disabled = false;
          btnUpdateNow.textContent = '重试更新';
        }
      } else {
        hint.textContent = '更新完成，正在重启…';
        fill.style.width = '100%';
      }
    } catch (err) {
      hint.textContent = '更新失败：' + ((err && err.message) || '未知错误');
      updating = false;
    } finally {
      if (typeof unsub === 'function') unsub();
    }
  }

  if (btnUpdateNow) btnUpdateNow.addEventListener('click', () => startUpdate());
  if (btnSignSettings) btnSignSettings.addEventListener('click', () => openSignSettings());
  if (btnUpdateAll) btnUpdateAll.addEventListener('click', () => updateAll());
  if (btnCleanCache) btnCleanCache.addEventListener('click', () => openCacheDialog());
  (async function init() {
    try {
      const s = await window.forgeGui.settings();
      savedSettings = s || {};
      setTheme((s && s.theme) || 'dark');
    } catch (_) {
      setTheme('dark');
    }
    try {
      const info = await window.forgeGui.info();
      if (info && info.appVersion) {
        window.__ccfVersion = info.appVersion;
        if (verText) verText.textContent = 'v' + info.appVersion;
      }
    } catch (_) {}
    view.refresh();
    checkUpdate();
  })();

  // 窗口获得焦点时刷新一下（别人刚生成完，切过来就能看到）
  window.addEventListener('focus', () => view.refresh());
})();
