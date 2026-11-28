// 公開してよい設定だけを置く（APIキー・合言葉は入れない）
window.APP_CONFIG = {
  // Supabase Edge Function「shopping-judge」のURL
  FUNCTION_URL: 'https://jqtmibcnllvbpwvzxlea.supabase.co/functions/v1/shopping-judge',
  // 上げると Service Worker が入れ替わり、古いキャッシュが消える
  VERSION: '1.0.2',
};
