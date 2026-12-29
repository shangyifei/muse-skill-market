/* 技能集市 Space 传输垫片：让 panel/app.js 逐字复制、不用改。
 *
 * app.js 按普通网页写法 fetch('/api/...')。在 Muse Space 里没有这个
 * HTTP 服务端，构建者把 panel/space-actions.ts 的动作挂到
 * window.__SKILL_MARKET_ACTIONS__ 上，本垫片把 /api/* 请求转成动作调用，
 * 返回形状与 server.py 完全一致。
 * 本地用 server.py 运行时没有动作对象，垫片不生效，fetch 照常走 HTTP。
 * 构建者禁止为了接接口去改 app.js / index.html / styles.css——
 * 只许加这一层垫片和动作接线。文件校验和见 panel/CHECKSUMS.sha256。
 */
"use strict";
(function () {
  var actions = window.__SKILL_MARKET_ACTIONS__;
  if (!actions) return; // 本地 server.py 模式：不拦截
  var nativeFetch = window.fetch.bind(window);
  function parseQuery(url) {
    var q = {};
    var i = url.indexOf("?");
    if (i < 0) return q;
    new URLSearchParams(url.slice(i + 1)).forEach(function (v, k) {
      q[k] = /^(limit|offset)$/.test(k) ? Number(v) : v;
    });
    return q;
  }
  function jsonResponse(obj) {
    return Promise.resolve(new Response(JSON.stringify(obj), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }));
  }
  window.fetch = function (input, opts) {
    var url = typeof input === "string" ? input : input.url;
    var path = url.split("?")[0];
    var q = parseQuery(url);
    try {
      if (path === "/api/panel") return actions.getPanel().then(jsonResponse);
      if (path === "/api/items") return actions.queryItems(q).then(jsonResponse);
      if (path === "/api/filter-counts")
        return actions.getFilterCounts(q).then(jsonResponse);
      if (path === "/api/suggest")
        return actions.suggestItems(q).then(jsonResponse);
      if (path === "/api/sources") return actions.getSources().then(jsonResponse);
      if (path === "/api/want") {
        var body = JSON.parse((opts && opts.body) || "{}");
        return actions.setWant(body).then(jsonResponse);
      }
    } catch (e) {
      return Promise.reject(e);
    }
    return nativeFetch(input, opts);
  };
})();
