// 実APIを通した確認（デプロイ済みの Edge Function を呼ぶ）。AIの出力なので、毎回同じとは限らない。
//   $env:JUDGE_URL="https://<ref>.supabase.co/functions/v1/shopping-judge"
//   $env:SHOPPING_PASSCODE="<合言葉>"
//   node test/live-check.mjs
const url = process.env.JUDGE_URL;
const pass = process.env.SHOPPING_PASSCODE;
if (!url || !pass) {
  console.error('JUDGE_URL と SHOPPING_PASSCODE を環境変数で指定してください');
  process.exit(2);
}

async function judge(text, items = []) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-app-passcode': pass },
    body: JSON.stringify({ text, items }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(`HTTP ${res.status} ${JSON.stringify(data)}`);
  return data.result;
}

const names = (xs) => xs.map((x) => x.name);
const cases = [
  {
    title: '指定テスト（空リスト）',
    text: 'えーと、牛乳2本と、あ、卵はまだあるか。パン買って、それとカレー作るからあれこれ。やっぱりパンはいいや',
    items: [],
    check: (r) =>
      r.adds.length === 1 && r.adds[0].name.includes('牛乳') && /2/.test(r.adds[0].quantity) &&
      r.unclear.some((u) => u.phrase.includes('あれこれ')) &&
      r.updates.length === 0 && r.removes.length === 0,
  },
  {
    title: '既存の取り消し・数量変更',
    text: '卵はいらなくなった。牛乳は3本にして',
    items: [
      { id: 'a', name: '牛乳', quantity: '1本' },
      { id: 'b', name: '卵', quantity: '' },
    ],
    check: (r) => r.removes.length === 1 && r.removes[0].id === 'b' && r.updates.length === 1 && r.updates[0].id === 'a' && /3/.test(r.updates[0].quantity) && r.adds.length === 0,
  },
  {
    title: '料理名から材料を推測しない',
    text: 'えーと、今夜はカレー作ろうかな',
    items: [],
    check: (r) => r.adds.length === 0,
  },
  {
    title: '既存と重複しない',
    text: '牛乳とパンを買う',
    items: [{ id: 'a', name: '牛乳', quantity: '' }],
    check: (r) => names(r.adds).length === 1 && r.adds[0].name.includes('パン'),
  },
];

let failed = 0;
for (const c of cases) {
  try {
    const r = await judge(c.text, c.items);
    const ok = c.check(r);
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.title}`);
    if (!ok) console.log('   結果:', JSON.stringify(r));
  } catch (e) {
    failed++;
    console.log(`ERROR ${c.title}: ${e.message}`);
  }
}
process.exit(failed ? 1 : 0);
