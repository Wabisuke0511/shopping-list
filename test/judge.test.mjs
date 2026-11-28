// 判定ロジックのオフラインテスト（APIは呼ばない）。実行: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMA, SYSTEM_PROMPT, buildUserMessage, normalizeResult, normName } from '../supabase/functions/shopping-judge/prompt.ts';

const items = [
  { id: 'a', name: '牛乳', quantity: '1本' },
  { id: 'b', name: '卵', quantity: '' },
];

test('スキーマ：全プロパティが required で additionalProperties:false', () => {
  const check = (s) => {
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(check);
    }
    if (s.type === 'array') check(s.items);
  };
  check(SCHEMA);
});

test('プロンプトに主要ルールが入っている', () => {
  for (const w of ['推測して足してはいけない', 'まだある', '後の発言を優先', 'unclear', '空文字']) {
    assert.ok(SYSTEM_PROMPT.includes(w), w);
  }
});

test('buildUserMessage：番号つきで現在のリストを渡す', () => {
  const m = buildUserMessage('パン買う', items);
  assert.match(m, /1\. 牛乳 1本/);
  assert.match(m, /2\. 卵\n/);
  assert.match(m, /パン買う/);
  assert.match(buildUserMessage('x', []), /（空）/);
});

// 依頼文のテスト入力に対する「期待される判定結果」を、正規化後も保てるか確認する。
// 入力:「えーと、牛乳2本と、あ、卵はまだあるか。パン買って、それとカレー作るからあれこれ。やっぱりパンはいいや」
// 期待: 追加は「牛乳 2本」のみ。「あれこれ」は要確認。
test('指定テスト：期待どおりの出力は、そのまま通る（空リスト）', () => {
  const modelOutput = {
    adds: [{ name: '牛乳', quantity: '2本' }],
    updates: [],
    removes: [],
    unclear: [{ phrase: 'あれこれ', reason: '何を買うか分からない' }],
  };
  const r = normalizeResult(modelOutput, []);
  assert.deepEqual(r.adds, [{ name: '牛乳', quantity: '2本' }]);
  assert.deepEqual(r.updates, []);
  assert.deepEqual(r.removes, []);
  assert.deepEqual(r.unclear, [{ phrase: 'あれこれ', reason: '何を買うか分からない' }]);
});

test('normalizeResult：存在しない番号は捨てる', () => {
  const r = normalizeResult({ adds: [], updates: [{ no: 9, quantity: '3' }], removes: [{ no: 0 }, { no: 1.5 }], unclear: [] }, items);
  assert.deepEqual(r.updates, []);
  assert.deepEqual(r.removes, []);
});

test('normalizeResult：番号を id と現在の名前に解決する', () => {
  const r = normalizeResult({ adds: [], updates: [{ no: 1, quantity: '3本' }], removes: [{ no: 2 }], unclear: [] }, items);
  assert.deepEqual(r.updates, [{ id: 'a', name: '牛乳', oldQuantity: '1本', quantity: '3本' }]);
  assert.deepEqual(r.removes, [{ id: 'b', name: '卵' }]);
});

test('normalizeResult：既存と同じ品名の追加は重複させない（表記ゆれ含む）', () => {
  const r = normalizeResult({ adds: [{ name: 'ぎゅうにゅう', quantity: '' }, { name: '牛乳', quantity: '' }, { name: 'ﾀﾏｺﾞ', quantity: '' }], updates: [], removes: [], unclear: [] }, [
    { id: 'a', name: '牛乳', quantity: '1本' },
    { id: 'c', name: 'タマゴ', quantity: '' },
  ]);
  // 「ぎゅうにゅう」は別表記なので追加される。「牛乳」「ﾀﾏｺﾞ」は既存と同じ扱いで落ちる
  assert.deepEqual(r.adds.map((a) => a.name), ['ぎゅうにゅう']);
});

test('normalizeResult：既存の物を数量つきで言い直したら数量変更になる', () => {
  const r = normalizeResult({ adds: [{ name: '牛乳', quantity: '3本' }], updates: [], removes: [], unclear: [] }, items);
  assert.deepEqual(r.adds, []);
  assert.deepEqual(r.updates, [{ id: 'a', name: '牛乳', oldQuantity: '1本', quantity: '3本' }]);
});

test('normalizeResult：削除と数量変更が同じ物に付いたら削除を優先', () => {
  const r = normalizeResult({ adds: [], updates: [{ no: 1, quantity: '2本' }], removes: [{ no: 1 }], unclear: [] }, items);
  assert.equal(r.updates.length, 0);
  assert.equal(r.removes.length, 1);
});

test('normalizeResult：同じ数量への変更・追加内の重複・空の品名は捨てる', () => {
  const r = normalizeResult({
    adds: [{ name: 'パン', quantity: '' }, { name: 'ぱん', quantity: '2斤' }, { name: '  ', quantity: '' }],
    updates: [{ no: 1, quantity: '1本' }],
    removes: [],
    unclear: [{ phrase: 'あれ', reason: '' }, { phrase: 'あれ', reason: '特定できない' }, { phrase: '', reason: 'x' }],
  }, items);
  assert.deepEqual(r.adds, [{ name: 'ぱん', quantity: '2斤' }]); // 後の発言を優先
  assert.deepEqual(r.updates, []);
  assert.deepEqual(r.unclear, [{ phrase: 'あれ', reason: '特定できない' }]);
});

test('normalizeResult：壊れた入力でも落ちない', () => {
  for (const bad of [null, undefined, 'x', 3, [], { adds: 'x', updates: {}, removes: null }]) {
    const r = normalizeResult(bad, items);
    assert.deepEqual(r, { adds: [], updates: [], removes: [], unclear: [] });
  }
});

test('normName：全角半角・カナ・空白の差を吸収', () => {
  assert.equal(normName('ＡＢＣ　パン'), normName('abc ぱん'));
});
