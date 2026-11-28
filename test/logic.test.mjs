// 画面側ロジック（logic.js）のテスト。実行: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const L = createRequire(import.meta.url)('../logic.js');

let n = 0;
const mk = () => 'id' + ++n;
const base = () => [
  { id: 'a', name: '牛乳', quantity: '1本', checked: false, addedAt: 1 },
  { id: 'b', name: '卵', quantity: '', checked: true, addedAt: 2 },
];

test('追加：新しい物だけが末尾に入り、元の配列は変わらない', () => {
  const items = base();
  const cand = { adds: [{ name: 'パン', quantity: '', include: true }], updates: [], removes: [], unclear: [] };
  const next = L.applyCandidates(items, cand, mk, 100);
  assert.equal(items.length, 2);
  assert.deepEqual(next.map((i) => i.name), ['牛乳', '卵', 'パン']);
  assert.equal(next[2].checked, false);
  assert.equal(next[2].addedAt, 100);
});

test('チェックを外した候補は反映しない', () => {
  const cand = {
    adds: [{ name: 'パン', quantity: '', include: false }],
    updates: [{ id: 'a', quantity: '5本', include: false }],
    removes: [{ id: 'b', include: false }],
    unclear: [],
  };
  assert.deepEqual(L.applyCandidates(base(), cand, mk, 1), base());
});

test('数量変更・削除が反映される', () => {
  const cand = {
    adds: [],
    updates: [{ id: 'a', quantity: ' 3本 ', include: true }],
    removes: [{ id: 'b', include: true }],
    unclear: [],
  };
  const next = L.applyCandidates(base(), cand, mk, 1);
  assert.equal(next.length, 1);
  assert.equal(next[0].quantity, '3本');
});

test('ユーザーが直した名前が既存と同じなら重複させない', () => {
  const cand = { adds: [{ name: 'ぎゅうにゅう', quantity: '', include: true }, { name: ' 牛乳 ', quantity: '', include: true }], updates: [], removes: [], unclear: [] };
  const next = L.applyCandidates(base(), cand, mk, 1);
  assert.deepEqual(next.map((i) => i.name), ['牛乳', '卵', 'ぎゅうにゅう']);
});

test('追加内の重複・空の名前は入らない', () => {
  const cand = { adds: [{ name: 'パン', quantity: '', include: true }, { name: 'ぱん', quantity: '', include: true }, { name: '  ', quantity: '', include: true }], updates: [], removes: [], unclear: [] };
  assert.equal(L.applyCandidates([], cand, mk, 1).length, 1);
});

test('削除済みの物を同じ反映で追加し直せる', () => {
  const cand = { adds: [{ name: '卵', quantity: '10個', include: true }], updates: [], removes: [{ id: 'b', include: true }], unclear: [] };
  const next = L.applyCandidates(base(), cand, mk, 1);
  assert.deepEqual(next.map((i) => [i.name, i.quantity, i.checked]), [['牛乳', '1本', false], ['卵', '10個', false]]);
});

test('チェックの切り替えと、購入済みの一括削除', () => {
  let items = L.toggleItem(base(), 'a');
  assert.equal(items[0].checked, true);
  items = L.clearChecked(items);
  assert.equal(items.length, 0);
});

test('sanitizeItems：壊れた保存データでも落ちない', () => {
  assert.deepEqual(L.sanitizeItems(null), []);
  assert.deepEqual(L.sanitizeItems([{ id: 1 }, null, { id: 'x', name: 'パン' }]), [{ id: 'x', name: 'パン', quantity: '', checked: false, addedAt: 0 }]);
});

test('toCandidates：初期状態は全部「反映する」', () => {
  const c = L.toCandidates({ adds: [{ name: 'a', quantity: '' }], updates: [], removes: [{ id: 'b', name: '卵' }], unclear: [{ phrase: 'あれ', reason: '' }] });
  assert.equal(c.adds[0].include, true);
  assert.equal(c.removes[0].include, true);
  assert.equal(c.unclear.length, 1);
});
