/* Перенесення прогресу гравця на нову адресу гри (Cloudflare, tictactoe.anytimegames.net, 2026-12).
 *
 * Браузер тримає збереження окремо для кожної адреси, тому стара адреса (Vercel, middleware.ts)
 * читає свій прогрес і відкриває нову з #ttt-save=<base64url JSON>
 * { v: 1, items: { "ttt-…": "…" }, refreshToken?: "…" }. Фрагмент не доходить до сервера.
 * Цей файл виконується першим у <head>, до коду гри:
 *
 *   - тут ще немає прогресу (немає ttt-wallet і ttt-campaign) - беремо все, що прийшло, і
 *     refresh token входу Firebase (гра обміняє його на той самий uid - рейтинг не губиться,
 *     див. ensureAnonymousUser у game/src/lib/onlineGame.ts);
 *   - прогрес тут уже є (гравець встиг пограти на новій адресі) - лишаємо його, дописуємо
 *     лише ключі, яких тут немає;
 *   - фрагмент одразу прибирається з адреси.
 *
 * Старий прогрес лишається на старій адресі як резервна копія (?bridge=0 відкриває її без переходу).
 */
(function () {
  'use strict';
  var m = /(?:^#|&)ttt-save=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (!m) return;
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* старі браузери */ }
  var result = 'failed';
  try {
    var b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var data = JSON.parse(new TextDecoder().decode(bytes));
    var items = data && data.v === 1 && data.items;
    if (items && typeof items === 'object') {
      var fresh = localStorage.getItem('ttt-wallet') == null && localStorage.getItem('ttt-campaign') == null;
      for (var key in items) {
        if (!/^ttt-[A-Za-z0-9_.-]+$/.test(key) || typeof items[key] !== 'string') continue;
        if (fresh || localStorage.getItem(key) == null) localStorage.setItem(key, items[key]);
      }
      if (fresh && typeof data.refreshToken === 'string' && data.refreshToken) localStorage.setItem('ttt-auth-transfer', data.refreshToken);
      result = fresh ? 'imported' : 'kept';
    }
  } catch (e) { result = 'failed'; }
  window.TttSaveTransfer = result;
})();
