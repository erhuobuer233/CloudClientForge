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
  const footSep = document.getElementById('footSep');
  const btnSettings = document.getElementById('btnSettings');
  const btnUpdateAll = document.getElementById('btnUpdateAll');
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
  });

  if (btnRefresh) btnRefresh.addEventListener('click', () => view.refresh(true));
  if (btnMain) btnMain.addEventListener('click', () => window.forgeGui.openMain());
  if (btnOpenMain) btnOpenMain.addEventListener('click', () => window.forgeGui.openMain());
  if (btnClose) btnClose.addEventListener('click', () => window.forgeGui.requestClose());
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

  /** 有新版本时在底部显示提示 +「立即更新」；没有/失败则隐藏 */
  function renderUpdate(res) {
    if (!updateText) return;
    if (res && res.newer) {
      updateUrl = res.url;
      latestInfo = res;
      updateText.textContent = '发现新版本 v' + res.latest;
      updateText.classList.remove('hidden');
      updateText.classList.add('new');
      updateText.title = res.url;
      if (footSep) footSep.classList.remove('hidden');
      if (btnUpdateNow && res.zipUrl) {
        btnUpdateNow.classList.remove('hidden');
        btnUpdateNow.textContent = '立即更新';
      }
    } else {
      updateUrl = null;
      latestInfo = null;
      updateText.classList.add('hidden');
      updateText.classList.remove('new');
      if (footSep) footSep.classList.add('hidden');
      if (btnUpdateNow) btnUpdateNow.classList.add('hidden');
    }
  }

  /**
   * 检查更新。
   * silent=true（启动时自动检查）：只在发现新版本时显示；没新版本 / 失败都不显示。
   * 返回结果给设置弹窗展示。
   */
  async function checkUpdate(silent) {
    let res = null;
    try {
      res = await window.forgeGui.checkUpdate();
    } catch (_) {
      res = null;
    }
    if (res && res.ok && verText) verText.textContent = 'v' + res.current;
    if (silent) {
      if (res && res.ok && res.newer) renderUpdate(res);
      else renderUpdate(null);
    } else {
      renderUpdate(res && res.ok && res.newer ? res : null);
    }
    return res || { ok: false };
  }

  if (updateText) {
    updateText.addEventListener('click', () => {
      if (updateUrl) window.forgeGui.openExternal(updateUrl);
    });
  }

  // ---------------- 设置 / 关闭行为 ----------------
  // 关闭启动器时：每次询问 / 最小化到托盘 / 直接退出（保存在 settings.json 的 closeAction）
  async function openSettings() {
    let s = {};
    try {
      s = (await window.forgeGui.settings()) || {};
    } catch (_) {}
    const cur = s.closeAction || 'ask';
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.dataset.kind = 'settings';
    overlay.innerHTML = `
      <div class="dialog" role="dialog" aria-modal="true">
        <div class="dialog-title">设置</div>
        <div class="dialog-body">关闭启动器时：</div>
        <div class="settings-group">
          <label class="settings-option"><input type="radio" name="closeAction" value="ask" /> 每次询问</label>
          <label class="settings-option"><input type="radio" name="closeAction" value="tray" /> 最小化到托盘</label>
          <label class="settings-option"><input type="radio" name="closeAction" value="quit" /> 直接退出程序</label>
        </div>
        <div class="dialog-sub">在询问弹窗里勾选「记住我的选择」，也会保存到这里。</div>
        <div class="dialog-sub">提示：启动器读取时长时会打开客户端页面，这个过程等同于顺便登录并领取每日免费时长，无需再单独签到。</div>
        <div class="settings-section">
          <div class="dialog-body">版本 <b id="settingsVer">v—</b></div>
          <div class="dialog-sub" id="settingsUpdateStatus">点击「检查更新」查看是否有新版本</div>
          <div class="settings-tools">
            <button class="mini-btn" data-act="check-update" type="button">检查更新</button>
            <button class="mini-btn" data-act="cache" type="button">清理运行缓存</button>
            <button class="mini-btn accent hidden" data-act="update-now" type="button">立即更新</button>
          </div>
        </div>
        <div class="dialog-actions">
          <button class="mini-btn" data-act="cancel" type="button">取消</button>
          <button class="mini-btn strong" data-act="ok" type="button">保存</button>
        </div>
      </div>`;
    overlay.querySelectorAll('input[name="closeAction"]').forEach((r) => {
      r.checked = r.value === cur;
    });

    const statusEl = overlay.querySelector('#settingsUpdateStatus');
    const verEl = overlay.querySelector('#settingsVer');
    const btnCheck = overlay.querySelector('[data-act="check-update"]');
    const btnUpdateHere = overlay.querySelector('[data-act="update-now"]');
    if (verEl) verEl.textContent = 'v' + (window.__ccfVersion || '—');
    if (btnCheck) {
      btnCheck.addEventListener('click', async () => {
        btnCheck.disabled = true;
        if (statusEl) statusEl.textContent = '检查更新中…';
        if (btnUpdateHere) btnUpdateHere.classList.add('hidden');
        const res = await checkUpdate(true);
        btnCheck.disabled = false;
        if (res && res.ok) {
          if (res.newer) {
            if (statusEl) statusEl.textContent = '发现新版本 v' + res.latest;
            if (btnUpdateHere && res.zipUrl) btnUpdateHere.classList.remove('hidden');
          } else if (statusEl) {
            statusEl.textContent = '已是最新版本';
          }
        } else if (statusEl) {
          statusEl.textContent = '暂时无法检查更新';
        }
      });
    }
    if (btnUpdateHere) {
      btnUpdateHere.addEventListener('click', () => {
        close();
        startUpdate();
      });
    }
    const btnCacheHere = overlay.querySelector('[data-act="cache"]');
    if (btnCacheHere) {
      btnCacheHere.addEventListener('click', () => {
        close();
        openCacheDialog();
      });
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
        const picked = overlay.querySelector('input[name="closeAction"]:checked');
        const val = picked ? picked.value : 'ask';
        try {
          const cur2 = (await window.forgeGui.settings()) || {};
          cur2.closeAction = val;
          await window.forgeGui.saveSettings(cur2);
        } catch (_) {}
        if (view && view.toast) view.toast('设置已保存');
        close();
      }
    });
    document.getElementById('window').appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('show'));
  }

  /** 主进程在 closeAction='ask' 时发来这个请求：让用户选「最小化到托盘 / 退出程序」 */
  function showClosePrompt() {
    if (document.querySelector('.overlay[data-kind="close-prompt"]')) return;
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.dataset.kind = 'close-prompt';
    overlay.innerHTML = `
      <div class="dialog" role="dialog" aria-modal="true">
        <div class="dialog-title">关闭启动器</div>
        <div class="dialog-body">请选择关闭方式：</div>
        <label class="dialog-check"><input type="checkbox" id="closeRemember" /> 记住我的选择</label>
        <div class="dialog-actions">
          <button class="mini-btn" data-act="cancel" type="button">取消</button>
          <button class="mini-btn" data-act="tray" type="button">最小化到托盘</button>
          <button class="mini-btn danger-solid" data-act="quit" type="button">退出程序</button>
        </div>
      </div>`;
    const close = () => {
      overlay.classList.remove('show');
      setTimeout(() => overlay.remove(), 160);
    };
    overlay.addEventListener('click', async (e) => {
      if (e.target === overlay) return close();
      const act = e.target && e.target.dataset && e.target.dataset.act;
      // 点复选框 / 文字（没有 data-act）不要当成「取消」关闭弹窗
      if (!act) return;
      if (act === 'cancel') return close();
      const remember = !!overlay.querySelector('#closeRemember').checked;
      try {
        await window.forgeGui.closeDecide(act, remember);
      } catch (_) {}
      if (act === 'tray') close();
    });
    document.getElementById('window').appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('show'));
  }

  if (window.forgeGui.onClosePrompt) window.forgeGui.onClosePrompt(showClosePrompt);
  if (btnSettings) btnSettings.addEventListener('click', () => openSettings());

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
  if (btnUpdateAll) btnUpdateAll.addEventListener('click', () => updateAll());
  (async function init() {
    try {
      const s = await window.forgeGui.settings();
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
    // 启动时自动检测一次：只有发现新版本才在底部显示，没新版本或失败不显示
    checkUpdate(true);
  })();

  // 窗口获得焦点时刷新一下（别人刚生成完，切过来就能看到）
  window.addEventListener('focus', () => view.refresh());
})();
