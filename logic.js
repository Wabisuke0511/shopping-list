// 画面側の純粋ロジック（DOMに触れない）。ブラウザでは window.Logic、Nodeのテストでは module.exports。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Logic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // 重複判定用：全角半角・大文字小文字・空白・カタカナ/ひらがなの差を無視する
  function normName(s) {
    return String(s)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); })
      .replace(/[\s　・、。,.]/g, '');
  }

  // 判定結果(result)から、画面で使う候補リストを作る。include=true が初期値（全部反映する）
  function toCandidates(result) {
    return {
      adds: result.adds.map(function (a) { return { name: a.name, quantity: a.quantity, include: true }; }),
      updates: result.updates.map(function (u) {
        return { id: u.id, name: u.name, oldQuantity: u.oldQuantity, quantity: u.quantity, include: true };
      }),
      removes: result.removes.map(function (r) { return { id: r.id, name: r.name, include: true }; }),
      unclear: result.unclear.map(function (c) { return { phrase: c.phrase, reason: c.reason }; }),
    };
  }

  // 候補(cand)を items に反映して、新しい配列を返す。items 自体は書き換えない。
  // ユーザーが候補の名前・数量を直していても動くよう、追加時にも重複チェックをする。
  function applyCandidates(items, cand, makeId, now) {
    var removeIds = {};
    cand.removes.forEach(function (r) { if (r.include) removeIds[r.id] = true; });
    var updates = {};
    cand.updates.forEach(function (u) { if (u.include) updates[u.id] = u.quantity; });

    var next = items
      .filter(function (it) { return !removeIds[it.id]; })
      .map(function (it) {
        if (Object.prototype.hasOwnProperty.call(updates, it.id)) {
          return Object.assign({}, it, { quantity: String(updates[it.id]).trim() });
        }
        return it;
      });

    var seen = {};
    next.forEach(function (it) { seen[normName(it.name)] = true; });
    cand.adds.forEach(function (a) {
      if (!a.include) return;
      var name = String(a.name).trim();
      if (!name) return;
      var key = normName(name);
      if (seen[key]) return;
      seen[key] = true;
      next.push({ id: makeId(), name: name, quantity: String(a.quantity || '').trim(), checked: false, addedAt: now });
    });
    return next;
  }

  function toggleItem(items, id) {
    return items.map(function (it) { return it.id === id ? Object.assign({}, it, { checked: !it.checked }) : it; });
  }

  function clearChecked(items) {
    return items.filter(function (it) { return !it.checked; });
  }

  // localStorage から読んだ値を安全に items 配列へ（壊れていても落ちない）
  function sanitizeItems(v) {
    if (!Array.isArray(v)) return [];
    return v.filter(function (it) { return it && typeof it.id === 'string' && typeof it.name === 'string'; })
      .map(function (it) {
        return { id: it.id, name: it.name, quantity: typeof it.quantity === 'string' ? it.quantity : '', checked: !!it.checked, addedAt: it.addedAt || 0 };
      });
  }

  return { normName: normName, toCandidates: toCandidates, applyCandidates: applyCandidates, toggleItem: toggleItem, clearChecked: clearChecked, sanitizeItems: sanitizeItems };
});
