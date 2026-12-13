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
      if (item.updating || updatingRows.has(item.exePath)) {
        toast('正在更新中，更新完成后再启动', 'error');
        return;
      }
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
    // 免费 / 付费时长、畅玩卡状态
    const durationState = new Map();  // exePath -> { status: 'loading'|'ok'|'error', data, error, ts }
    // 跨进程更新监视：更新也可能由「关掉程序前启动的那个进程」继续跑
    let lastSig = '';
    let watching = false;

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
      // 兜底：万一没收到 done/fail 事件，也别让进度条永久占着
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
    }

    /**
     * 列表重新渲染后，把还在更新的行接上进度条。
     * 刷新可以随时发生（包括更新期间），这样「更新完一个就能立刻用一个」，
     * 不用等整条队列跑完。
     */
    function syncRowProgress() {
      for (const [exePath, entry] of updatingRows) {
        const rec = rowByPath.get(exePath);
        if (!rec) continue;
        const row = rec.row;
        const item = rec.item || {};
        // 锁文件里的进度可能比内存里的更新（程序重启后重新接上）
        if (Number.isFinite(Number(item.updatingPercent))) {
          entry.percent = Math.max(entry.percent || 0, Number(item.updatingPercent));
        }
        const btn = row.querySelector('.mini-btn.update');
        if (btn) {
          entry.btn = btn;
          btn.disabled = true;
          btn.textContent = '更新 ' + entry.percent + '%';
        }
        const launch = row.querySelector('.mini-btn.launch');
        if (launch) {
          entry.launch = launch;
          launch.disabled = true;
        }
        let bar = row.querySelector('.client-progress');
        if (!bar) {
          bar = document.createElement('div');
          bar.className = 'client-progress';
          const fill = document.createElement('div');
          fill.className = 'client-progress-fill';
          bar.appendChild(fill);
          row.appendChild(bar);
        }
        entry.bar = bar;
        entry.fill = bar.querySelector('.client-progress-fill');
        if (entry.fill) entry.fill.style.width = entry.percent + '%';
      }
    }

    // ---- 免费 / 付费时长、畅玩卡 ----
    function fmtDuration(minutes) {
      const m = Math.max(0, Math.round(Number(minutes) || 0));
      if (m < 60) return m + ' 分钟';
      const h = Math.floor(m / 60);
      const mm = m % 60;
      return mm ? h + ' 小时 ' + mm + ' 分' : h + ' 小时';
    }

    function durationText(item) {
      const st = durationState.get(item.exePath);
      if (!st) return '时长：—';
      if (st.status === 'loading') return '时长读取中…';
      if (st.status === 'error') return '时长：' + (st.error || '读取失败');
      const d = st.data || {};
      const parts = [];
      if (Number.isFinite(Number(d.freeMinutes)) && Number.isFinite(Number(d.paidMinutes))) {
        parts.push('免费 ' + fmtDuration(d.freeMinutes), '付费 ' + fmtDuration(d.paidMinutes));
      } else if (d.totalMinutes !== undefined) {
        parts.push('剩余 ' + fmtDuration(d.totalMinutes));
      }
      const card = d.card || {};
      if (card.active) {
        if (card.remainingMs) {
          const days = Math.floor(card.remainingMs / 86400000);
          const hours = Math.floor((card.remainingMs % 86400000) / 3600000);
          if (days > 0) parts.push('畅玩卡剩余 ' + days + ' 天' + (hours ? ' ' + hours + ' 小时' : ''));
          else if (hours > 0) parts.push('畅玩卡剩余 ' + hours + ' 小时');
          else parts.push('畅玩卡剩余不足 1 小时');
        } else if (card.expireAt) {
          const dt = new Date(card.expireAt);
          const p = (n) => String(n).padStart(2, '0');
          parts.push('畅玩卡至 ' + dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate()));
        } else {
          parts.push('畅玩卡已开通');
        }
      } else {
        parts.push('畅玩卡未开通');
      }
      return parts.join(' · ');
    }

    function updateDurationRow(exePath) {
      const rec = rowByPath.get(exePath);
      if (!rec) return;
      const el = rec.row.querySelector('.client-time');
      if (!el) return;
      const st = durationState.get(exePath);
      el.textContent = durationText(rec.item);
      el.title =
        st && st.status === 'ok' && st.data && st.data.approximate
          ? '这些字段是自动识别的，单位可能不准；可在 duration-adapters.json 里按域名精确配置'
          : '';
    }

    /** 读取列表里这些客户端的时长；force=true 时忽略缓存（点「刷新」时用） */
    async function loadDurations(list, force) {
      if (!window.forgeGui.clientDurations) return;
      const targets = (list || []).filter((it) => !it.updating && !it.placeholder);
      if (!targets.length) return;

      const now = Date.now();
      const toRead = [];
      for (const it of targets) {
        const st = durationState.get(it.exePath);
        const fresh = st && st.status === 'ok' && !force && now - (st.ts || 0) < 120000;
        if (!fresh) {
          durationState.set(it.exePath, { status: 'loading', ts: now });
          updateDurationRow(it.exePath);
          toRead.push(it.exePath);
        }
      }
      if (!toRead.length) return;

      try {
        const res = await window.forgeGui.clientDurations(toRead, { force });
        for (const r of res || []) {
          if (r.error) durationState.set(r.exePath, { status: 'error', error: r.error, ts: Date.now() });
          else durationState.set(r.exePath, { status: 'ok', data: r, ts: Date.now() });
          updateDurationRow(r.exePath);
        }
      } catch (_) {
        /* 读取失败时保留「读取中」会一直转，这里标记为失败 */
        for (const p of toRead) {
          if (!durationState.has(p) || durationState.get(p).status === 'loading') {
            durationState.set(p, { status: 'error', error: '读取失败', ts: Date.now() });
            updateDurationRow(p);
          }
        }
      }
    }

    /** 只刷新一行：更新完成后立刻把这一行的版本号 / 按钮换成新的，不用等整条队列 */
    async function refreshRow(exePath) {
      let list = [];
      try {
        list = (await window.forgeGui.listClients()) || [];
      } catch (_) {
        return false;
      }
      const item = list.find((it) => it.exePath === exePath);
      const rec = rowByPath.get(exePath);
      if (!item || !rec) return false;
      // 主进程可能还没清掉 updating 标记，先当作「还没好」
      if (item.updating) return false;
      const fresh = buildRow(item);
      const oldRow = rec.row;
      if (oldRow && oldRow.parentNode) oldRow.parentNode.replaceChild(fresh, oldRow);
      return true;
    }

    function onProgress(p) {
      const entry = updatingRows.get(p.exePath);
      if (!entry) return;
      entry.percent = Math.max(entry.percent, p.percent || 0);
      if (entry.fill) entry.fill.style.width = entry.percent + '%';
      if (entry.btn && entry.percent < 100) entry.btn.textContent = '更新 ' + entry.percent + '%';
      if (p.stage !== 'done' && p.stage !== 'fail') return;

      if (p.stage === 'fail') {
        setTimeout(() => {
          detachProgress(p.exePath);
          toast('更新失败，可以点「更新」重试', 'error');
        }, 600);
        return;
      }

      // 成功：只替换这一行；其它还在更新的行不受影响
      const settle = (delay, isLastTry) =>
        setTimeout(() => {
          if (!updatingRows.has(p.exePath)) return;
          refreshRow(p.exePath)
            .then((ok) => {
              if (!updatingRows.has(p.exePath)) return;
              if (ok) {
                const e = updatingRows.get(p.exePath);
                if (e && e.guard) clearTimeout(e.guard);
                updatingRows.delete(p.exePath);
              } else if (isLastTry) {
                detachProgress(p.exePath);
                refresh();
              }
            })
            .catch(() => {});
        }, delay);
      // 主进程清标记 / 写新文件有先后，给两次机会
      settle(700, false);
      settle(1800, true);
    }

    if (window.forgeGui.onClientUpdateProgress) {
      window.forgeGui.onClientUpdateProgress(onProgress);
    }

    // ---- 跨进程更新监视 -------------------------------------------------
    // 关掉窗口（甚至整个程序）后，更新可能还在由原来的进程继续跑。
    // 新实例没有进度事件，所以定期扫一次：锁/版本变了就刷新，进度原地更新。
    function itemsSignature(list) {
      return list
        .map((it) => [it.exePath, it.clientVersion || '', it.updating ? 1 : 0].join('|'))
        .join(';');
    }

    function applyPercents(list) {
      for (const it of list) {
        const rec = rowByPath.get(it.exePath);
        if (!rec) continue;
        const pct = Number(it.updatingPercent) || 0;
        const fill = rec.row.querySelector('.client-progress-fill');
        if (fill && it.updating) fill.style.width = pct + '%';
        const entry = updatingRows.get(it.exePath);
        if (entry) {
          entry.percent = Math.max(entry.percent || 0, pct);
          if (entry.btn) entry.btn.textContent = '更新 ' + entry.percent + '%';
        }
      }
    }

    async function pollOnce() {
      if (refreshing) return;
      if (!watching && !updatingRows.size) return;
      let list = [];
      try {
        list = (await window.forgeGui.listClients()) || [];
      } catch (_) {
        return;
      }
      watching = list.some((it) => it.updating);
      const sig = itemsSignature(list);
      if (sig !== lastSig) {
        // 更新开始 / 结束 / 版本变了：重画列表（完成后按钮和版本号随之更新）
        lastSig = sig;
        refresh();
        return;
      }
      applyPercents(list);
    }

    setInterval(() => {
      pollOnce().catch(() => {});
    }, 2000);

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
      name.textContent = item.displayName || item.name;
      meta.appendChild(name);
      // 旧版会显示「v1.4.4 → v1.4.5」徽标，版本号就不再单独占一行；
      // 域名 / 大小这些文件夹信息不再显示。
      if (!(item.outdated && item.canUpdate)) {
        const sub = document.createElement('div');
        sub.className = 'client-sub';
        sub.textContent = item.clientVersion ? 'v' + item.clientVersion : '版本未知';
        meta.appendChild(sub);
      }
      const timeLine = document.createElement('div');
      timeLine.className = 'client-time';
      timeLine.textContent = durationText(item);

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
        // 主进程把「正在更新」的客户端补回列表时（比如关掉窗口又打开、甚至重启程序），
        // 直接显示成更新中的样子（进度来自磁盘上的锁）
        if (item.updating) {
          btnUpdate.disabled = true;
          btnUpdate.textContent = '更新 ' + (Number(item.updatingPercent) || 0) + '%';
        }
      }

      const btnLaunch = document.createElement('button');
      btnLaunch.className = 'mini-btn strong launch';
      btnLaunch.type = 'button';
      btnLaunch.textContent = '启动';
      if (item.updating) btnLaunch.disabled = true;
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
      // 时长单独占一整行，避免在窄列里被截断
      row.appendChild(timeLine);
      // 更新中的卡片自带进度条（重启程序后也能看到，不依赖内存里的进度事件）
      if (item.updating) {
        const bar = document.createElement('div');
        bar.className = 'client-progress';
        const fill = document.createElement('div');
        fill.className = 'client-progress-fill';
        fill.style.width = (Number(item.updatingPercent) || 0) + '%';
        bar.appendChild(fill);
        row.appendChild(bar);
      }
      row.addEventListener('dblclick', () => doLaunch(item));
      rowByPath.set(item.exePath, { row, item });
      return row;
    }

    async function refresh(forceDurations) {
      if (refreshing) return;
      refreshing = true;
      try {
        closeMenu();
        const list = (await window.forgeGui.listClients()) || [];
        lastSig = itemsSignature(list);
        watching = list.some((it) => it.updating);
        if (countEl) countEl.textContent = String(list.length);
        listEl.innerHTML = '';
        rowByPath.clear();
        if (!list.length) {
          if (emptyEl) emptyEl.classList.remove('hidden');
          if (subEl) subEl.textContent = '从 Cloudgame\\ 扫到的成品，双击卡片或点「启动」直接运行';
          syncRowProgress();
          loadDurations(list, !!forceDurations);
          if (opts.onRefreshed) opts.onRefreshed(list);
          return;
        }
        if (emptyEl) emptyEl.classList.add('hidden');
        if (subEl) subEl.textContent = `共 ${list.length} 个 · 双击卡片或点「启动」直接运行`;
        for (const item of list) listEl.appendChild(buildRow(item));
        syncRowProgress();
        loadDurations(list, !!forceDurations);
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
      const targets = list.filter((it) => it.outdated && it.canUpdate && !it.updating);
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
