// 判定ロジック（プロンプト・出力スキーマ・結果の正規化）。
// Edge Function（Deno）と、Nodeのテストの両方から import するので、
// 型注釈だけの「消せるTypeScript」で書く（enum や parameter property は使わない）。

export const MODEL = "claude-haiku-5-5";

export interface Item {
  id: string;
  name: string;
  quantity: string;
}

export interface Result {
  adds: { name: string; quantity: string }[];
  updates: { id: string; name: string; oldQuantity: string; quantity: string }[];
  removes: { id: string; name: string }[];
  unclear: { phrase: string; reason: string }[];
}

// 構造化出力のスキーマ。全項目 required・additionalProperties:false。
// 「数量なし」は null ではなく空文字 "" で表す（スキーマを単純に保つため）。
export const SCHEMA = {
  type: "object",
  properties: {
    adds: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          quantity: { type: "string" },
        },
        required: ["name", "quantity"],
        additionalProperties: false,
      },
    },
    updates: {
      type: "array",
      items: {
        type: "object",
        properties: {
          no: { type: "integer" },
          quantity: { type: "string" },
        },
        required: ["no", "quantity"],
        additionalProperties: false,
      },
    },
    removes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          no: { type: "integer" },
        },
        required: ["no"],
        additionalProperties: false,
      },
    },
    unclear: {
      type: "array",
      items: {
        type: "object",
        properties: {
          phrase: { type: "string" },
          reason: { type: "string" },
        },
        required: ["phrase", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["adds", "updates", "removes", "unclear"],
  additionalProperties: false,
} as const;

export const SYSTEM_PROMPT = `あなたは「話すだけ買い物リスト」の判定係です。
ユーザーが思いつくままに話した内容（音声入力の書き起こし）と、現在の買い物リストを受け取り、リストへの変更案だけをJSONで返します。

# 出力の意味
- adds: 新しく買い物リストに足す物。{name, quantity}
- updates: 既存リストの物の数量変更。{no, quantity}（no は現在のリストの番号）
- removes: 既存リストから外す物。{no}
- unclear: 品名が特定できず、追加できなかった発言。{phrase, reason}
変更がなければ、すべて空の配列にします。

# 判定ルール
1. 買う物として口にした物だけを抽出する。料理名や用途から材料を推測して足してはいけない。
   例:「カレー作るからあれこれ」からは、カレーの材料を何も足さない。
2. 「まだある」「いらない」「やっぱりやめた」「買わなくていい」とした物は追加しない。
   その物が現在のリストにあれば removes に入れる。
3. 後の発言を優先する。取り消し、数量の変更、言い直しは、最後に言った内容に従う。
   同じ入力の中で一度言ってから取り消した物は、adds に入れない（現在のリストにあるときだけ removes に入れる）。
4. 「えーと」「あのー」などのつなぎ言葉、独り言、雑談、買い物と関係ない話は無視する。
5. 数量は、ユーザーが言った場合だけ付ける。言った通りの表現（「2本」「1パック」「3個」）で書く。言っていなければ空文字 "" にする。
6. 「あれ」「それ」「あれこれ」「いつもの」など、指す物が特定できない発言は追加しない。
   unclear に、その発言の言葉（phrase）と、短い理由（reason）を入れる。
7. 現在のリストにすでにある物は adds に入れない。同じ物の言い直しや重複もまとめて1つにする。
8. 現在のリストにある物の数量を変えたいと言ったら updates に入れる。品名ではなく番号 no で指定する。
   「もう1本」のような相対的な言い方は、現在の数量が数えられるときだけ合計した数量にする。数えられなければ unclear に入れる。
9. name は買い物リストに書く短い名詞にする（「卵を」→「卵」）。
   現在のリストにある物と同じ物を指すときは、リストの表記に合わせる。
10. 迷ったときは追加しない。誤って足すより、足し忘れの方がユーザーにとって安全。

# 例（現在のリストが空のとき）
入力: 「あー、トイレットペーパーと、ネギ3本ね。あ、ネギは家にあったわ」
出力: adds=[{name:"トイレットペーパー", quantity:""}]、他は空。

# 例（現在のリスト: 1.牛乳 1本 / 2.卵 6個）
入力: 「卵はやめとく。牛乳は2本にして。あとそれも」
出力: removes=[{no:2}]、updates=[{no:1, quantity:"2本"}]、unclear=[{phrase:"それ", reason:"何を指すか分からない"}]、adds は空。`;

export function buildUserMessage(text: string, items: Item[]): string {
  const list = items.length === 0
    ? "（空）"
    : items.map((it, i) => `${i + 1}. ${it.name}${it.quantity ? " " + it.quantity : ""}`).join("\n");
  return `# 現在の買い物リスト\n${list}\n\n# ユーザーが話した内容\n${text}`;
}

// 重複判定用：全角半角・大文字小文字・空白・カタカナ/ひらがなの差を無視する
export function normName(s: string): string {
  return String(s)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s　・、。,.]/g, "");
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

// モデルの出力を検証・整形する。スキーマで形は保証されるが、
// 存在しない番号・重複・既存と同じ品名などはここで落とす（二重の安全網）。
export function normalizeResult(raw: unknown, items: Item[]): Result {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const itemByNo = (n: unknown): Item | null =>
    typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= items.length ? items[n - 1] : null;

  const removeMap = new Map<string, { id: string; name: string }>();
  for (const x of arr(r.removes)) {
    const it = itemByNo((x as Record<string, unknown>)?.no);
    if (it) removeMap.set(it.id, { id: it.id, name: it.name });
  }

  const updateMap = new Map<string, Result["updates"][number]>();
  for (const x of arr(r.updates)) {
    const o = x as Record<string, unknown>;
    const it = itemByNo(o?.no);
    if (!it || removeMap.has(it.id)) continue;
    const quantity = str(o.quantity, 40);
    if (quantity === it.quantity) continue;
    updateMap.set(it.id, { id: it.id, name: it.name, oldQuantity: it.quantity, quantity });
  }

  const existing = new Map<string, Item>();
  for (const it of items) existing.set(normName(it.name), it);

  const addMap = new Map<string, { name: string; quantity: string }>();
  for (const x of arr(r.adds)) {
    const o = x as Record<string, unknown>;
    const name = str(o?.name, 60);
    if (!name) continue;
    const quantity = str(o.quantity, 40);
    const key = normName(name);
    const dup = existing.get(key);
    if (dup) {
      // すでにリストにある物。数量を言い直していて、まだ変更案がなければ数量変更にする
      if (quantity && quantity !== dup.quantity && !removeMap.has(dup.id) && !updateMap.has(dup.id)) {
        updateMap.set(dup.id, { id: dup.id, name: dup.name, oldQuantity: dup.quantity, quantity });
      }
      continue;
    }
    addMap.set(key, { name, quantity });
  }

  const unclearMap = new Map<string, { phrase: string; reason: string }>();
  for (const x of arr(r.unclear)) {
    const o = x as Record<string, unknown>;
    const phrase = str(o?.phrase, 60);
    if (!phrase) continue;
    unclearMap.set(phrase, { phrase, reason: str(o.reason, 80) });
  }

  return {
    adds: [...addMap.values()],
    updates: [...updateMap.values()],
    removes: [...removeMap.values()],
    unclear: [...unclearMap.values()].slice(0, 20),
  };
}
