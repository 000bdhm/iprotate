// Injected at document start by the iOS shell. Exposes the same Api the Android
// Capacitor plugin provides, so the web bundle runs unchanged on both platforms.
(function () {
  if (window.iprotate) return;

  var seq = 0;
  var pending = {};

  function call(method, data) {
    return new Promise(function (resolve, reject) {
      var id = String(++seq);
      pending[id] = { resolve: resolve, reject: reject };
      window.webkit.messageHandlers.iprotate.postMessage({ id: id, method: method, data: data || {} });
    });
  }

  var api = {};
  [
    'getState',
    'getHistory',
    'start',
    'stop',
    'changeIp',
    'saveSettings',
    'setKillswitch',
    'setSplit',
    'openVpnSettings',
    'clearHistory',
    'addProxies',
    'removeProxy',
    'clearProxies',
    'clearProxyCache',
    'testProxy',
    'testAllProxies',
    'listApps',
  ].forEach(function (method) {
    api[method] = function (data) {
      return call(method, data);
    };
  });

  api._resolve = function (id, text) {
    var p = pending[id];
    if (!p) return;
    delete pending[id];
    var value;
    try {
      value = JSON.parse(text);
    } catch (e) {
      p.reject(e);
      return;
    }
    p.resolve(value);
  };

  window.iprotate = api;
})();
