(function () {
  const STORAGE_KEY = "chromalzw_experiments_v1";
  const SEED_DATA = [
  {
    "id": "373e17fa",
    "name": "Chromatic Prism RD-1.2",
    "scene": "prism",
    "mode": "rd-lzw",
    "paletteSize": 64,
    "lambda": 1.2,
    "ditherStrength": 0.75,
    "frameReuse": true,
    "metrics": {
      "bytes": 34372,
      "kb": 33.57,
      "psnr": 25.13,
      "mse": 199.5,
      "avgPhraseLen": 11.53,
      "totalPhrases": 24981,
      "dictClears": 0,
      "maxDictSize": 3333,
      "reusedPct": 0,
      "bpp": 0.95,
      "encodeMs": 329
    },
    "createdAt": "2026-12-20 12:27:25 UTC"
  }
];
  const origFetch = window.fetch.bind(window);

  const isLocalServer =
    (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '::1');

  function makeId() {
    if (window.crypto && window.crypto.randomUUID) {
      return window.crypto.randomUUID().slice(0, 8);
    }
    return Math.random().toString(16).slice(2, 10);
  }

  function jsonResp(payload, status = 200) {
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function loadItems() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
    return JSON.parse(JSON.stringify(SEED_DATA));
  }

  function saveItems(items) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (_) {}
  }

  function handleStaticApi(pathname, method, bodyText) {
    if (pathname === '/api/health' && method === 'GET') {
      return jsonResp({ status: 'ok', app: 'ChromaLZW', mode: 'pages' }, 200);
    }
    if (pathname === '/api/experiments' && method === 'GET') {
      return jsonResp({ experiments: loadItems() }, 200);
    }
    if (pathname === '/api/experiments' && method === 'POST') {
      let body = {};
      try {
        body = bodyText ? JSON.parse(bodyText) : {};
      } catch (_) {
        return jsonResp({ error: 'Invalid JSON' }, 400);
      }
      const items = loadItems();
      const item = (() => {
        return {
          id: makeId(),
          name: String(body.name || 'Untitled Benchmark').trim().slice(0, 80),
          scene: String(body.scene || 'sunset'),
          mode: String(body.mode || 'rd-lzw'),
          paletteSize: Number(body.paletteSize || 64),
          lambda: Number(body.lambda ?? 1.2),
          ditherStrength: Number(body.ditherStrength ?? 0.75),
          frameReuse: Boolean(body.frameReuse ?? true),
          metrics: body.metrics || {},
          createdAt: new Date().toISOString().slice(0, 19) + 'Z',
        };
      })();
      if (!item) return jsonResp({ error: 'Invalid payload' }, 400);
      items.unshift(item);
      const trimmed = items.slice(0, 40);
      saveItems(trimmed);
      return jsonResp({ experiment: item, experiments: trimmed }, 201);
    }
    if (pathname.startsWith('/api/experiments/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/experiments/'.length));
      const items = loadItems().filter((x) => String(x.id) !== id);
      saveItems(items);
      return jsonResp({ deleted: id, experiments: items }, 200);
    }
    return null;
  }

  window.fetch = async function (input, init) {
    const rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
    let url;
    try {
      url = new URL(rawUrl, window.location.href);
    } catch (_) {
      return origFetch(input, init);
    }
    const apiIdx = url.pathname.indexOf('/api/');
    if (apiIdx === -1) {
      return origFetch(input, init);
    }
    const apiPath = url.pathname.slice(apiIdx);
    const method = ((init && init.method) || (typeof input !== 'string' && input && input.method) || 'GET').toUpperCase();
    const bodyText = init && typeof init.body === 'string' ? init.body : '';

    if (!isLocalServer) {
      const res = handleStaticApi(apiPath, method, bodyText);
      if (res) return res;
    }

    try {
      const live = await origFetch(input, init);
      if (live.ok || (live.status !== 404 && live.status !== 405 && live.status !== 501)) {
        return live;
      }
    } catch (_) {}

    const fallback = handleStaticApi(apiPath, method, bodyText);
    return fallback || jsonResp({ error: 'Endpoint unavailable in static mode' }, 404);
  };
})();
