'use strict';

/**
 * 客户端列表视图（主窗口的「启动器」标签 + 独立启动器窗口共用）
 *
 * 用法：
 *   const view = window.CloudClientsView.mount({
 *     listEl, emptyEl, subEl, countEl, onEmptyAction, onToast,
 *   });
 *   view.refresh();
 */
(function () {
  function fmtSize(b) {
    if (!b) return '';
    if (b >= 1024 * 1024 * 1024) return (b / 1024 / 1024 / 1024).toFixed(1) + ' GB';
    if (b >= 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
    return Math.round(b / 1024) + ' KB';
  }

  function fmtDate(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /** 深色/浅色都用的轻提示 */
  function makeToast(host) {
    let el = null;
    let timer = null;
    return function toast(text, kind) {
      if (!el) {
        el = document.createElement('div');
        el.className = 'toast';
        host.appendChild(el);
      }
      el.textContent = text;
      el.className = 'toast show' + (kind === 'error' ? ' error' : '');
      clearTimeout(timer);
      timer = setTimeout(() => {
        el.className = 'toast';
      }, 2400);
    };
  }

  /** 圆角确认框 */
  function askConfirm(host, opts) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'overlay';
      overlay.innerHTML = `
        <div class="dialog" role="dialog" aria-modal="true">
          <div class="dialog-title"></div>
          <div class="dialog-body"></div>
          <div class="dialog-actions">
            <button class="mini-btn" data-act="cancel" type="button">取消</button>
            <button class="mini-btn danger-solid" data-act="ok" type="button"></button>
          </div>
        </div>`;
      overlay.querySelector('.dialog-title').textContent = opts.title || '确认';
      overlay.querySelector('.dialog-body').textContent = opts.body || '';
      overlay.querySelector('[data-act="ok"]').textContent = opts.okText || '确定';

      const close = (val) => {
        overlay.classList.remove('show');
        setTimeout(() => overlay.remove(), 160);
        resolve(val);
      };
      overlay.addEventListener('click', (e) => {
        const act = e.target && e.target.dataset && e.target.dataset.act;
        if (act === 'cancel') close(false);
        if (act === 'ok') close(true);
        if (e.target === overlay) close(false);
      });
      host.appendChild(overlay);
      requestAnimationFrame(() => overlay.classList.add('show'));
      overlay.querySelector('[data-act="cancel"]').focus();
    });
  }

  /** 圆角输入框（重命名） */
  function askText(host, opts) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'overlay';
      overlay.innerHTML = `
        <div class="dialog" role="dialog" aria-modal="true">
          <div class="dialog-title"></div>
          <div class="dialog-sub"></div>
          <input class="input dialog-input" spellcheck="false" />
          <div class="dialog-actions">
            <button class="mini-btn" data-act="cancel" type="button">取消</button>
            <button class="mini-btn strong" data-act="ok" type="button">保存</button>
          </div>
        </div>`;
      overlay.querySelector('.dialog-title').textContent = opts.title || '重命名';
      overlay.querySelector('.dialog-sub').textContent = opts.sub || '';
      const input = overlay.querySelector('.dialog-input');
      input.value = opts.value || '';

      const close = (val) => {
        overlay.classList.remove('show');
        setTimeout(() => overlay.remove(), 160);
        resolve(val);
      };
      const submit = () => {
        const v = input.value.trim();
        if (!v) return;
        close(v);
      };
      overlay.addEventListener('click', (e) => {
        const act = e.target && e.target.dataset && e.target.dataset.act;
        if (act === 'cancel') close(null);
        if (act === 'ok') submit();
        if (e.target === overlay) close(null);
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submit();
        if (e.key === 'Escape') close(null);
      });
      host.appendChild(overlay);
      requestAnimationFrame(() => overlay.classList.add('show'));
      input.focus();
      input.select();
    });
  }

  function mount(opts) {
    const host = opts.hostEl || document.getElementById('window');
    const listEl = opts.listEl;
    const emptyEl = opts.emptyEl;
    const subEl = opts.subEl;
    const countEl = opts.countEl;
    const toast = opts.onToast || makeToast(host);

    let refreshing = false;
    const rowByPath = new Map();
    let openMenu = null;

    function closeMenu() {
      if (openMenu) {
        openMenu.remove();
        openMenu = null;
      }
    }

    document.addEventListener('click', (e) => {
      if (openMenu && !openMenu.contains(e.target)) closeMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeMenu();
    });

    function menuFor(item, anchor) {
      closeMenu();
      const menu = document.createElement('div');
      menu.className = 'ctx-menu';
      const mk = (label, handler, danger) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ctx-item' + (danger ? ' danger' : '');
        b.textContent = label;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          closeMenu();
          handler();
        });
        menu.appendChild(b);
      };
      mk('重命名', () => doRename(item));
      mk('更换图标', () => doIcon(item));
      mk('删除客户端', () => doDelete(item), true);

      host.appendChild(menu);
      const r = anchor.getBoundingClientRect();
      const hr = host.getBoundingClientRect();
      menu.style.left = Math.round(r.right - hr.left - menu.offsetWidth) + 'px';
      menu.style.top = Math.round(r.bottom - hr.top + 6) + 'px';
      openMenu = menu;
    }

    async function doLaunch(item) {
      const res = await window.forgeGui.launchClient(item.exePath);
      if (res && res.ok) toast('已启动：' + item.name);
      else toast('启动失败：' + ((res && res.error) || '未知错误'), 'error');
    }

    async function doRename(item) {
      const name = await askText(host, {
        title: '重命名客户端',
        sub: '改的是 exe 文件名，同目录的 Start *.cmd 会一起更新',
        value: item.name,
      });
      if (!name || name === item.name) return;
      const res = await window.forgeGui.renameClient(item.exePath, name);
      if (res && res.ok) {
        toast('已重命名为：' + name);
        refresh();
      } else {
        toast('重命名失败：' + ((res && res.error) || '未知错误'), 'error');
      }
    }

    // 更新：支持排队 + 行内进度条
    const updatingRows = new Map();   // exePath -> { btn, oldText, bar, fill, percent, guard, launch }
    // 更新期间被推迟的列表刷新（见 refresh()）
    let pendingRefresh = false;

    function attachProgress(item, btn, oldText) {
      let bar = null;
      let fill = null;
      let launch = null;
      if (btn && btn.closest) {
        const row = btn.closest('.client');
        if (row) {
          bar = document.createElement('div');
          bar.className = 'client-progress';
          fill = document.createElement('div');
          fill.className = 'client-progress-fill';
          bar.appendChild(fill);
          row.appendChild(bar);
          // 更新时 exe 正在重建，先禁用「启动」，免得点了报「文件不存在」
          launch = row.querySelector('.mini-btn.launch');
          if (launch) launch.disabled = true;
        }
      }
      // 兜底：万一没收到 done/fail 事件，也别让刷新被永久挂起
      const guard = setTimeout(() => detachProgress(item.exePath), 10 * 60 * 1000);
      updatingRows.set(item.exePath, { btn, oldText, bar, fill, percent: 0, guard, launch });
    }

    function detachProgress(exePath) {
      const entry = updatingRows.get(exePath);
      if (!entry) return;
      if (entry.guard) clearTimeout(entry.guard);
      if (entry.bar) entry.bar.remove();
      if (entry.launch) entry.launch.disabled = false;
      if (entry.btn) {
        entry.btn.disabled = false;
        entry.btn.textContent = entry.oldText || '更新';
      }
      updatingRows.delete(exePath);
      // 最后一个更新结束：把更新期间攒下的刷新补上
      if (!updatingRows.size && pendingRefresh) {
        pendingRefresh = false;
        setTimeout(() => refresh(), 120);
      }
    }

    function onProgress(p) {
      const entry = updatingRows.get(p.exePath);
      if (!entry) return;
      entry.percent = Math.max(entry.percent, p.percent || 0);
      if (entry.fill) entry.fill.style.width = entry.percent + '%';
      if (entry.btn && entry.percent < 100) entry.btn.textContent = '更新 ' + entry.percent + '%';
      if (p.stage === 'done' || p.stage === 'fail') {
        setTimeout(() => detachProgress(p.exePath), 600);
        if (p.stage === 'done') setTimeout(() => refresh(), 700);
      }
    }

    if (window.forgeGui.onClientUpdateProgress) {
      window.forgeGui.onClientUpdateProgress(onProgress);
    }

    async function doUpdate(item, btn) {
      const oldText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '排队中…';
      attachProgress(item, btn, oldText);
      try {
        const res = await window.forgeGui.updateClient(item.exePath);
        if (res && res.ok) {
          if (res.position > 1) {
            btn.textContent = '排队 #' + res.position;
          } else {
            btn.textContent = '更新 0%';
          }
        } else {
          detachProgress(item.exePath);
          toast('更新失败：' + ((res && res.error) || '未知错误'), 'error');
        }
      } catch (err) {
        detachProgress(item.exePath);
        toast('更新失败：' + ((err && err.message) || '未知错误'), 'error');
      }
    }

    async function doIcon(item) {
      const res = await window.forgeGui.setClientIcon(item.exePath);
      if (res && res.ok) {
        toast('图标已更新，重启客户端生效');
        refresh();
      } else if (!(res && res.canceled)) {
        toast('更换图标失败：' + ((res && res.error) || '未知错误'), 'error');
      }
    }

    async function doDelete(item) {
      const ok = await askConfirm(host, {
        title: '删除客户端？',
        body: `会删掉整个文件夹（含 exe、zip、源码）：\nCloudgame\\${item.host}\n\n这个操作不可恢复。`,
        okText: '删除',
      });
      if (!ok) return;
      const res = await window.forgeGui.deleteClient(item.exePath);
      if (res && res.ok) {
        toast('已删除：' + item.name);
        refresh();
      } else {
        toast('删除失败：' + ((res && res.error) || '未知错误'), 'error');
      }
    }

    function buildRow(item) {
      const row = document.createElement('div');
      row.className = 'client';

      const icon = document.createElement('img');
      icon.className = 'client-icon';
      icon.alt = '';
      if (item.icon) icon.src = item.icon;
      else icon.style.visibility = 'hidden';

      const meta = document.createElement('div');
      meta.className = 'client-meta';
      const name = document.createElement('div');
      name.className = 'client-name';
      name.textContent = item.name;
      const sub = document.createElement('div');
      sub.className = 'client-sub';
      const verText = item.clientVersion ? 'v' + item.clientVersion : '版本未知';
      sub.textContent = [item.host, fmtSize(item.size), verText].filter(Boolean).join(' · ');
      meta.appendChild(name);
      meta.appendChild(sub);

      if (opts.isClaimEnabled && opts.isClaimEnabled(item)) {
        const claimBadge = document.createElement('span');
        claimBadge.className = 'client-badge claim';
        claimBadge.textContent = '自动领取';
        claimBadge.title = '启动器里点「一键领取」时会打开这个页面（隐藏窗口）让站点自动领取，然后关闭';
        meta.appendChild(claimBadge);
      }

      if (item.outdated) {
        const badge = document.createElement('span');
        badge.className = 'client-badge' + (item.canUpdate ? ' updatable' : '');
        badge.textContent = item.canUpdate
          ? (item.clientVersion ? 'v' + item.clientVersion + ' → v' + (window.__ccfVersion || '') : '旧版本 · 可更新')
          : '版本未知';
        badge.title = item.canUpdate ? '这个客户端是用旧版生成器做的，点「更新」重新生成' : '缺少目标网址，无法自动更新';
        meta.appendChild(badge);
      }

      const actions = document.createElement('div');
      actions.className = 'client-actions';

      let btnUpdate = null;
      if (item.outdated && item.canUpdate) {
        btnUpdate = document.createElement('button');
        btnUpdate.className = 'mini-btn accent update';
        btnUpdate.type = 'button';
        btnUpdate.textContent = '更新';
        btnUpdate.title = '用当前版本的 CloudClientForge 重新生成这个客户端';
        btnUpdate.addEventListener('click', (e) => {
          e.stopPropagation();
          doUpdate(item, btnUpdate);
        });
      }

      const btnLaunch = document.createElement('button');
      btnLaunch.className = 'mini-btn strong launch';
      btnLaunch.type = 'button';
      btnLaunch.textContent = '启动';
      btnLaunch.addEventListener('click', (e) => {
        e.stopPropagation();
        doLaunch(item);
      });

      const btnFolder = document.createElement('button');
      btnFolder.className = 'mini-btn';
      btnFolder.type = 'button';
      btnFolder.textContent = '文件夹';
      btnFolder.addEventListener('click', (e) => {
        e.stopPropagation();
        window.forgeGui.reveal(item.exePath);
      });

      const btnMore = document.createElement('button');
      btnMore.className = 'mini-btn ghost more';
      btnMore.type = 'button';
      btnMore.title = '更多';
      // 用 SVG 画三个点：字符「⋯」在不同字体/行高下会偏上或偏下
      btnMore.innerHTML =
        '<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">' +
        '<circle cx="4" cy="9" r="1.6"/><circle cx="9" cy="9" r="1.6"/><circle cx="14" cy="9" r="1.6"/>' +
        '</svg>';
      btnMore.addEventListener('click', (e) => {
        e.stopPropagation();
        if (openMenu) {
          closeMenu();
          return;
        }
        menuFor(item, btnMore);
      });

      if (btnUpdate) actions.appendChild(btnUpdate);
      actions.appendChild(btnLaunch);
      actions.appendChild(btnFolder);
      actions.appendChild(btnMore);

      row.appendChild(icon);
      row.appendChild(meta);
      row.appendChild(actions);
      row.addEventListener('dblclick', () => doLaunch(item));
      rowByPath.set(item.exePath, { row, item });
      return row;
    }

    async function refresh() {
      if (refreshing) return;
      // forge 更新时会先把客户端目录删掉再整体重建，这期间扫出来是空的。
      // 更新还没结束就不重扫，等最后一个更新完成后再刷新（见 detachProgress），
      // 否则启动器里的卡片会短暂「消失」。
      if (updatingRows.size > 0) {
        pendingRefresh = true;
        return;
      }
      refreshing = true;
      try {
        closeMenu();
        const list = (await window.forgeGui.listClients()) || [];
        // 扫描期间刚开始更新：同样别用「空列表」覆盖现有卡片
        if (updatingRows.size > 0) {
          pendingRefresh = true;
          return;
        }
        if (countEl) countEl.textContent = String(list.length);
        listEl.innerHTML = '';
        if (!list.length) {
          if (emptyEl) emptyEl.classList.remove('hidden');
          if (subEl) subEl.textContent = '从 Cloudgame\\ 扫到的成品，双击卡片或点「启动」直接运行';
          if (opts.onRefreshed) opts.onRefreshed(list);
          return;
        }
        if (emptyEl) emptyEl.classList.add('hidden');
        if (subEl) subEl.textContent = `共 ${list.length} 个 · 双击卡片或点「启动」直接运行`;
        for (const item of list) listEl.appendChild(buildRow(item));
        if (opts.onRefreshed) opts.onRefreshed(list);
      } finally {
        refreshing = false;
      }
    }

    /** 一键更新：只处理「用旧版生成器做的、且能读出入口网址」的客户端。 */
    async function updateAll() {
      let list = [];
      try {
        list = (await window.forgeGui.listClients()) || [];
      } catch (_) {
        return 0;
      }
      const targets = list.filter((it) => it.outdated && it.canUpdate);
      const manual = list.filter((it) => it.outdated && !it.canUpdate);
      let queued = 0;
      for (const item of targets) {
        const entry = rowByPath.get(item.exePath);
        // 只有需要更新的行才有「更新」按钮；别误抓到同一行的「启动」按钮
        const btn = entry ? entry.row.querySelector('.mini-btn.update') : null;
        const oldText = btn ? btn.textContent : '更新';
        if (btn) {
          btn.disabled = true;
          btn.textContent = '排队中…';
        }
        attachProgress(item, btn, oldText);
        try {
          const res = await window.forgeGui.updateClient(item.exePath);
          if (res && res.ok) queued += 1;
          else detachProgress(item.exePath);
        } catch (_) {
          detachProgress(item.exePath);
        }
      }
      return { queued, manual: manual.length, total: targets.length };
    }

    return { refresh, toast, updateAll };
  }

  window.CloudClientsView = { mount };
})();
