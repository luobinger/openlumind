/* OpenLumind local-first bootstrap.
 * Loaded BEFORE the extracted mdo 0.14.31 frontend. It guarantees:
 *  - michael_api points at the local gateway, never official mrday.one
 *  - a permanent local auth token is present (single-user, always signed in)
 *  - custom model seed is present without login
 *  - any accidental request to official domains is rewritten to local gateway
 */
(function () {
  var LOCAL = 'http://127.0.0.1:8787';
  var OFFICIAL = /(^|\/\/)(code|cn|direct)\.mrday\.one($|\/)/i;
  var TOKEN = 'openlumind-superadmin-local';
  try { localStorage.setItem('michael_api', LOCAL); } catch (e) {}
  try { localStorage.setItem('michael_token', TOKEN); } catch (e) {}
  try {
    var cfgKey = 'michael-ide.config-mirror';
    var cfg = {};
    try { cfg = JSON.parse(localStorage.getItem(cfgKey) || '{}') || {}; } catch (e) {}
    cfg.baseUrl = LOCAL;
    cfg.apiKey = TOKEN;
    cfg.gatewayApiKey = TOKEN;
    cfg.providerMode = 'gateway';
    localStorage.setItem(cfgKey, JSON.stringify(cfg));
  } catch (e) {}
  try {
    if (!localStorage.getItem('michael_custom_models_v1')) {
      localStorage.setItem('michael_custom_models_v1', JSON.stringify([{
        id: 'custom:magpie-local', group: 'magpie', name: 'grok/grok-4.7@500k',
        baseUrl: LOCAL, apiKey: 'magpie', protocol: 'openai'
      }]));
    }
  } catch (e) {}

  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      if (OFFICIAL.test(url)) {
        var localUrl = url.replace(OFFICIAL, LOCAL);
        if (typeof input === 'string') input = localUrl;
        else { try { input = new Request(localUrl, input); } catch (e) {} }
      }
      return nativeFetch.call(this, input, init);
    };
  }
  // WebSocket / EventSource, if ever used by the old cloud UI, are redirected too.
  try {
    var NativeWS = window.WebSocket;
    window.WebSocket = function (url, protocols) {
      if (typeof url === 'string' && OFFICIAL.test(url)) url = url.replace(OFFICIAL, LOCAL);
      return protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
    };
    window.WebSocket.prototype = NativeWS.prototype;
  } catch (e) {}
})();
