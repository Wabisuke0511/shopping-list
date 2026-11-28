// 話すだけ買い物リスト：画面の動き。ユーザー入力は textContent / value だけで扱い、innerHTML は使わない。
(function () {
  'use strict';
  var CFG = window.APP_CONFIG;
  var L = window.Logic;

  var KEY_ITEMS = 'voicelist:items';
  var KEY_PASS = 'voicelist:pass';
  var KEY_DRAFT = 'voicelist:draft';

  // ---- 保存（localStorage が使えない環境でも落ちない）----
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 容量超過・プライベートモード */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* noop */ } }

  var items = (function () {
    try { return L.sanitizeItems(JSON.parse(lsGet(KEY_ITEMS) || '[]')); } catch (e) { return []; }
  })();
  var cand = null; // 判定結果の候補（反映前）

  function saveItems() { lsSet(KEY_ITEMS, JSON.stringify(items)); }
  function makeId() {
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // ---- 要素 ----
  var $ = function (id) { return document.getElementById(id); };
  var viewSay = $('viewSay'), viewList = $('viewList');
  var tabSay = $('tabSay'), tabList = $('tabList'), countBadge = $('count');
  var input = $('input'), statusEl = $('status'), btnJudge = $('btnJudge');
  var candPanel = $('candidates'), candList = $('candList');
  var passPanel = $('passPanel'), passInput = $('passInput');
  var listEl = $('list'), emptyEl = $('empty'), btnClear = $('btnClear');
  var toastEl = $('toast');

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // ---- 表示 ----
  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
  }
  function setStatus(msg, isErr) {
    statusEl.textContent = msg || '';
    statusEl.classList.toggle('err', !!isErr);
  }
  function showTab(name) {
    var say = name === 'say';
    viewSay.hidden = !say;
    viewList.hidden = say;
    tabSay.classList.toggle('active', say);
    tabList.classList.toggle('active', !say);
    window.scrollTo(0, 0);
  }

  // ---- 買い物リスト ----
  function renderList() {
    listEl.textContent = '';
    items.forEach(function (it) {
      var li = el('li', it.checked ? 'done' : '');
      li.dataset.id = it.id;
      var box = el('span', 'box', it.checked ? '✓' : '');
      li.appendChild(box);
      li.appendChild(el('span', 'name', it.name));
      if (it.quantity) li.appendChild(el('span', 'qty', it.quantity));
      listEl.appendChild(li);
    });
    emptyEl.hidden = items.length > 0;
    var open = items.filter(function (it) { return !it.checked; }).length;
    var done = items.length - open;
    countBadge.textContent = String(open);
    countBadge.hidden = open === 0;
    btnClear.disabled = done === 0;
    btnClear.textContent = done ? '購入済みを削除（' + done + '）' : '購入済みを削除';
    btnClear.parentNode.hidden = items.length === 0;
  }

  listEl.addEventListener('click', function (e) {
    var li = e.target.closest('li');
    if (!li) return;
    items = L.toggleItem(items, li.dataset.id);
    saveItems();
    renderList();
  });

  btnClear.addEventListener('click', function () {
    var n = items.filter(function (it) { return it.checked; }).length;
    if (!n) return;
    items = L.clearChecked(items);
    saveItems();
    renderList();
    toast(n + '件を削除しました');
  });

  // ---- 判定 ----
  function updateOnline() {
    var online = navigator.onLine !== false;
    btnJudge.disabled = !online;
    if (!online) setStatus('圏外です。判定はできません（リストの閲覧・チェックはできます）', true);
    else if (statusEl.classList.contains('err') && /圏外/.test(statusEl.textContent)) setStatus('');
  }
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);

  function showPass(show) { passPanel.hidden = !show; if (show) passInput.focus(); }

  $('btnPassSave').addEventListener('click', function () {
    // 全角で入ってしまっても半角に直す（日本語キーボードで起きがち）
    var v = passInput.value.normalize('NFKC').replace(/\s+/g, '');
    if (!v) return;
    lsSet(KEY_PASS, v);
    passInput.value = '';
    showPass(false);
    setStatus('保存しました。もう一度「判定」を押してください');
  });

  input.addEventListener('input', function () { lsSet(KEY_DRAFT, input.value); });

  btnJudge.addEventListener('click', async function () {
    var text = input.value.trim();
    if (!text) { setStatus('話した内容を入力してください', true); return; }
    var pass = lsGet(KEY_PASS);
    if (!pass) { showPass(true); setStatus('先に合言葉を入力してください', true); return; }

    btnJudge.disabled = true;
    candPanel.hidden = true;
    cand = null;
    setStatus('判定中…');
    var timer = null;
    try {
      var ctrl = new AbortController();
      timer = setTimeout(function () { ctrl.abort(); }, 30000);
      var res = await fetch(CFG.FUNCTION_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-app-passcode': pass },
        body: JSON.stringify({
          text: text,
          items: items.map(function (it) { return { id: it.id, name: it.name, quantity: it.quantity }; }),
        }),
        signal: ctrl.signal,
      });
      if (res.status === 401) {
        lsDel(KEY_PASS);
        showPass(true);
        setStatus('合言葉が違います。入力し直してください', true);
        return;
      }
      if (res.status === 429) { setStatus('使いすぎです。少し待ってからもう一度どうぞ', true); return; }
      if (!res.ok) { setStatus('判定に失敗しました（' + res.status + '）。もう一度お試しください', true); return; }
      var data = await res.json();
      if (!data || !data.ok || !data.result) { setStatus('判定結果を読み取れませんでした', true); return; }
      cand = L.toCandidates(data.result);
      if (!cand.adds.length && !cand.updates.length && !cand.removes.length && !cand.unclear.length) {
        cand = null;
        setStatus('変更はありませんでした（買う物が見つかりませんでした）');
        return;
      }
      setStatus('');
      renderCandidates();
    } catch (e) {
      setStatus(e && e.name === 'AbortError' ? '時間がかかりすぎました。もう一度お試しください' : '通信に失敗しました', true);
    } finally {
      if (timer) clearTimeout(timer);
      updateOnlineKeepStatus();
    }
  });
  function updateOnlineKeepStatus() { btnJudge.disabled = navigator.onLine === false; }

  // ---- 候補の確認・修正 ----
  function checkbox(obj, row) {
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = obj.include;
    cb.setAttribute('aria-label', '反映する');
    cb.addEventListener('change', function () { obj.include = cb.checked; row.classList.toggle('off', !cb.checked); });
    return cb;
  }
  function textField(cls, value, placeholder, onInput) {
    var i = document.createElement('input');
    i.type = 'text';
    i.className = cls;
    i.value = value;
    i.placeholder = placeholder;
    i.autocomplete = 'off';
    i.addEventListener('input', function () { onInput(i.value); });
    return i;
  }
  function tag(kind, label) { return el('span', 'tag ' + kind, label); }

  function renderCandidates() {
    candList.textContent = '';
    if (!cand) { candPanel.hidden = true; return; }

    if (cand.adds.length) {
      candList.appendChild(el('div', 'sect', '追加'));
      cand.adds.forEach(function (a) {
        var row = el('div', 'cand');
        row.appendChild(checkbox(a, row));
        var body = el('div', 'body');
        body.appendChild(tag('add', '追加'));
        var f = el('div', 'fields');
        f.appendChild(textField('f-name', a.name, '品名', function (v) { a.name = v; }));
        f.appendChild(textField('f-qty', a.quantity, '数量', function (v) { a.quantity = v; }));
        body.appendChild(f);
        row.appendChild(body);
        candList.appendChild(row);
      });
    }

    if (cand.updates.length) {
      candList.appendChild(el('div', 'sect', '数量の変更'));
      cand.updates.forEach(function (u) {
        var row = el('div', 'cand');
        row.appendChild(checkbox(u, row));
        var body = el('div', 'body');
        body.appendChild(tag('upd', '変更'));
        var line = el('div', 'line');
        line.appendChild(document.createTextNode(u.name + '：' + (u.oldQuantity || '数量なし')));
        line.appendChild(el('span', 'arrow', ' → '));
        body.appendChild(line);
        var f = el('div', 'fields');
        f.appendChild(textField('f-qty', u.quantity, '新しい数量', function (v) { u.quantity = v; }));
        body.appendChild(f);
        row.appendChild(body);
        candList.appendChild(row);
      });
    }

    if (cand.removes.length) {
      candList.appendChild(el('div', 'sect', 'リストから削除'));
      cand.removes.forEach(function (r) {
        var row = el('div', 'cand');
        row.appendChild(checkbox(r, row));
        var body = el('div', 'body');
        body.appendChild(tag('del', '削除'));
        body.appendChild(el('div', 'line', r.name));
        row.appendChild(body);
        candList.appendChild(row);
      });
    }

    if (cand.unclear.length) {
      candList.appendChild(el('div', 'sect', '要確認（品名が分かりません）'));
      cand.unclear.forEach(function (c) {
        var row = el('div', 'cand unclear');
        var body = el('div', 'body');
        body.appendChild(el('div', 'line', '「' + c.phrase + '」'));
        if (c.reason) body.appendChild(el('div', 'reason', c.reason));
        var f = el('div', 'fields');
        var nameIn = textField('f-name', '', '品名を入力すれば追加', function () {});
        var qtyIn = textField('f-qty', '', '数量', function () {});
        var add = el('button', 'btn-mini', '追加');
        add.type = 'button';
        add.addEventListener('click', function () {
          var name = nameIn.value.trim();
          if (!name) { nameIn.focus(); return; }
          cand.adds.push({ name: name, quantity: qtyIn.value.trim(), include: true });
          cand.unclear = cand.unclear.filter(function (x) { return x !== c; });
          renderCandidates();
        });
        f.appendChild(nameIn);
        f.appendChild(qtyIn);
        f.appendChild(add);
        body.appendChild(f);
        row.appendChild(body);
        candList.appendChild(row);
      });
    }

    candPanel.hidden = false;
    candPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('btnCancel').addEventListener('click', function () {
    cand = null;
    candPanel.hidden = true;
  });

  $('btnApply').addEventListener('click', function () {
    if (!cand) return;
    var before = items.length;
    items = L.applyCandidates(items, cand, makeId, Date.now());
    saveItems();
    cand = null;
    candPanel.hidden = true;
    input.value = '';
    lsDel(KEY_DRAFT);
    setStatus('');
    renderList();
    showTab('list');
    toast('リストに反映しました（' + before + '→' + items.length + '件）');
  });

  // ---- タブ ----
  tabSay.addEventListener('click', function () { showTab('say'); });
  tabList.addEventListener('click', function () { showTab('list'); });

  // ---- 起動 ----
  input.value = lsGet(KEY_DRAFT) || '';
  renderList();
  updateOnline();
  if (items.length) showTab('list');

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js?v=' + encodeURIComponent(CFG.VERSION)).catch(function () { /* 登録失敗でも通常動作 */ });
  }
})();
