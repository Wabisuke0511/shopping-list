# Voice List（話すだけ買い物リスト）

思いつくまま話した（入力した）内容から、買う物だけをAIが判定して買い物リストにするPWA。利用者は1人。

- フロント: vanilla HTML/CSS/JS（ビルドなし）。GitHub Pages で公開
- 判定API: Supabase Edge Function `shopping-judge`（Claude `claude-haiku-5-5`、構造化JSON出力）
- APIキーと合言葉は Supabase の Secret にだけ置く（フロント・Gitには入れない）
- リストは端末の localStorage に保存。圏外でも閲覧・チェック・削除ができる（判定だけはネット必須）

## ファイル

| パス | 役割 |
|---|---|
| `index.html` `style.css` `app.js` | 画面 |
| `logic.js` | 画面側の純粋ロジック（候補の反映・重複排除） |
| `config.js` | 公開してよい設定（Function URL、バージョン） |
| `sw.js` `manifest.json` `*.png` | PWA |
| `supabase/functions/shopping-judge/index.ts` | 判定API（認証・Claude呼び出し） |
| `supabase/functions/shopping-judge/prompt.ts` | 判定ルール（プロンプト）・出力スキーマ・結果の整形 |
| `test/` | テスト |

## テスト

```powershell
node --test test/logic.test.mjs test/judge.test.mjs
```

オフラインで動き、APIは呼びません（Node 22.18以上。`.ts` をそのまま読み込みます）。

デプロイ後、実APIを通した確認（AIの出力なので毎回同じとは限りません）:

```powershell
$env:JUDGE_URL = "https://jqtmibcnllvbpwvzxlea.supabase.co/functions/v1/shopping-judge"
$env:SHOPPING_PASSCODE = "<合言葉>"
node test/live-check.mjs
```

先頭の「指定テスト」が、依頼文の入力（牛乳2本・卵はまだある・パンはやめた・あれこれ）で
「追加は牛乳 2本のみ／あれこれは要確認」になることの確認です。

## 公開手順（あなたが行う作業）

### 1. Anthropic APIキーを用意する
1. https://console.anthropic.com にログインし、**Settings → API Keys → Create Key** で作成（名前は `shopping-list` など）。`sk-ant-...` は一度しか表示されないので控える。
2. **Settings → Billing** でクレジットを購入（最低額で足ります。1回の判定は0.1円未満の見込み）。
3. すでに Supabase に `ANTHROPIC_API_KEY` を設定済み（oshiete-sensei など）なら、手順2-3の設定は不要です。確認は手順3の `secrets list`。

### 2. 合言葉を決める
推測されにくい長い文字列にします。次のコマンドでランダムに作れます。

```powershell
-join ((48..57) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
```

### 3. Supabase に判定APIを置く
`C:\dev\voice task list` で実行します。プロジェクトは oshiete-sensei と同じ `jqtmibcnllvbpwvzxlea`（ANTHROPIC_API_KEY 設定済み） です。

```powershell
npx supabase login
npx supabase secrets list --project-ref jqtmibcnllvbpwvzxlea
```

`ANTHROPIC_API_KEY` が一覧にあれば、次の1行目は省きます（**上書きしないこと**。他のアプリも使っています）。

```powershell
npx supabase secrets set ANTHROPIC_API_KEY=sk-ant-ここにキー --project-ref jqtmibcnllvbpwvzxlea
npx supabase secrets set SHOPPING_PASSCODE=ここに合言葉 --project-ref jqtmibcnllvbpwvzxlea
npx supabase functions deploy shopping-judge --no-verify-jwt --project-ref jqtmibcnllvbpwvzxlea
```

`--no-verify-jwt` は必須です（合言葉で守る作りのため）。

### 4. GitHub Pages で公開する
GitHub で空のリポジトリ（例 `shopping-list`、**Public**）を作ります。無料プランの Pages は公開リポジトリが前提です。中身に秘密はありません（APIキーも合言葉も入っていません）。

```powershell
git init
git add .
git commit -m "話すだけ買い物リスト"
git branch -M main
git remote add origin https://github.com/<ユーザー名>/shopping-list.git
git push -u origin main
```

GitHub のリポジトリで **Settings → Pages → Source: Deploy from a branch → main / (root)** を選んで保存。数分後に `https://<ユーザー名>.github.io/shopping-list/` で開けます。

### 5.（推奨）呼び出し元をそのページだけに絞る
```powershell
npx supabase secrets set SHOPPING_ALLOWED_ORIGIN=https://<ユーザー名>.github.io --project-ref jqtmibcnllvbpwvzxlea
```
設定後はFunctionの再デプロイが要る場合があります。うまくいかなければ手順3のdeployをもう一度実行してください。

### 6. iPhone に入れる
1. **Safari**で手順4のURLを開く（Chromeではなく Safari）。
2. 共有ボタン → **ホーム画面に追加**。
3. ホーム画面のアイコンから起動 → 「話す」タブで、最初に合言葉を入力（端末に保存され、以降は不要）。
4. テキスト欄をタップし、キーボードの🎤で話す → **判定** → 確認・修正 → **反映**。

## 使い方の補足
- 「要確認」の発言は、品名を入れて「追加」を押すと候補に移ります。
- 「リスト」タブで物をタップするとチェック。「購入済みを削除」でまとめて消せます。
- 判定前に入力した文章は端末に自動保存されます（閉じても消えません）。
- 合言葉を変えたいときは、`SHOPPING_PASSCODE` を設定し直す → 端末側は次回の判定で「合言葉が違います」と出るので入れ直し。
- アプリを更新したら `config.js` の `VERSION` を上げると、端末のキャッシュが入れ替わります。

## 判定ルールを直したいとき
`supabase/functions/shopping-judge/prompt.ts` の `SYSTEM_PROMPT` を編集し、手順3のdeployだけ再実行します。
