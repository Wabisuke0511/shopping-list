// 話すだけ買い物リスト：判定API（Supabase Edge Function / Deno）
//  POST { text, items:[{id,name,quantity}] }   Header: x-app-passcode: <合言葉>
//  → { ok:true, result:{ adds, updates, removes, unclear } }
//  ・APIキーはここ（サーバー側の Secret）にだけ置く。フロントには出さない
//  ・合言葉(SHOPPING_PASSCODE)が一致しない呼び出しは401
//  ・デプロイは --no-verify-jwt（SupabaseのJWT検証ではなく合言葉で守る）
//  Secrets: ANTHROPIC_API_KEY, SHOPPING_PASSCODE, （任意）SHOPPING_ALLOWED_ORIGIN
//  ※ Secret はプロジェクト内の全Functionで共有される。他アプリと衝突しないよう SHOPPING_ を付けている
import Anthropic from "npm:@anthropic-ai/sdk@1.14.0";
import { buildUserMessage, MODEL, normalizeResult, SCHEMA, SYSTEM_PROMPT } from "./prompt.ts";
import type { Item } from "./prompt.ts";

const MAX_TEXT = 2000;
const MAX_ITEMS = 300;

const allowOrigin = Deno.env.get("SHOPPING_ALLOWED_ORIGIN") ?? "*";
const corsHeaders = {
  "Access-Control-Allow-Origin": allowOrigin,
  "Access-Control-Allow-Headers": "content-type, x-app-passcode",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// ---- 合言葉チェック（ハッシュ化して固定長で比較）----
async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}
async function passcodeOk(given: string): Promise<boolean> {
  const expected = Deno.env.get("SHOPPING_PASSCODE");
  if (!expected) return false; // 未設定なら全拒否（うっかり公開を防ぐ）
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ---- 簡易レート制限（インスタンス単位・ベストエフォート）----
const hits: number[] = [];
const fails: number[] = [];
function over(log: number[], limit: number, windowMs: number): boolean {
  const now = Date.now();
  while (log.length && now - log[0] > windowMs) log.shift();
  return log.length >= limit;
}

let client: Anthropic | null = null;
const getClient = () => (client ??= new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") }));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  if (over(fails, 10, 10 * 60_000)) return json({ error: "rate_limited" }, 429);
  if (!(await passcodeOk(req.headers.get("x-app-passcode") ?? ""))) {
    fails.push(Date.now());
    return json({ error: "unauthorized" }, 401);
  }
  if (over(hits, 30, 60_000)) return json({ error: "rate_limited" }, 429);
  hits.push(Date.now());

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_TEXT) return json({ error: "bad_text" }, 400);
  const rawItems = Array.isArray(body?.items) ? body!.items as unknown[] : [];
  if (rawItems.length > MAX_ITEMS) return json({ error: "too_many_items" }, 400);
  const items: Item[] = rawItems.map((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    return {
      id: String(o.id ?? "").slice(0, 64),
      name: String(o.name ?? "").slice(0, 100),
      quantity: String(o.quantity ?? "").slice(0, 40),
    };
  }).filter((it) => it.id && it.name);

  try {
    const res = await getClient().messages.create({
      model: MODEL,
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: buildUserMessage(text, items) }],
    });
    if (res.stop_reason === "refusal") return json({ error: "refused" }, 422);
    if (res.stop_reason === "max_tokens") return json({ error: "truncated" }, 502);
    const block = res.content.find((b) => b.type === "text");
    if (!block || block.type !== "text") return json({ error: "empty_response" }, 502);
    let parsed: unknown;
    try {
      parsed = JSON.parse(block.text);
    } catch {
      return json({ error: "invalid_json" }, 502);
    }
    return json({ ok: true, result: normalizeResult(parsed, items) });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: "upstream_rate_limited" }, 429);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "upstream_auth" }, 502);
    if (e instanceof Anthropic.APIError) return json({ error: "upstream_error", status: e.status }, 502);
    console.error(e);
    return json({ error: "internal" }, 500);
  }
});
