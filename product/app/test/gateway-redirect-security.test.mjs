import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const {
  GatewayClient,
  GatewaySecurityError,
  MAX_GATEWAY_REDIRECTS,
  isPrivateGatewayHeader,
  resolveGatewayRedirect,
  stripPrivateHeadersForCrossOrigin,
} = await import("../src-next/core/gateway/index.ts");

function normalizeHeaders(headers) {
  const out = {};
  if (!headers) return out;
  for (const [key, value] of Object.entries(headers)) {
    out[key.toLowerCase()] = value;
  }
  return out;
}

function redirectResponse(status, location) {
  const headers = location === undefined ? {} : { location };
  return new Response(null, { status, headers });
}

function jsonResponse(body = { ok: true }) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function isReason(expected) {
  return (err) => {
    assert.ok(err instanceof GatewaySecurityError, `expected GatewaySecurityError, got ${err}`);
    assert.equal(err.reason, expected);
    return true;
  };
}

describe("D-group gateway redirect protection", () => {
  test("跨源 302 重定向剥离认证与私有头，保留安全头（真实 GatewayClient 调用链）", async () => {
    const calls = [];
    const client = new GatewayClient({
      baseUrl: "https://gateway.example",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        if (calls.length === 1) {
          return redirectResponse(302, "https://other.example/v1/models");
        }
        return jsonResponse({ object: "list", data: [] });
      },
    });

    await client.listModels({
      authorization: "Bearer top-secret",
      apiKey: "api-secret",
      googApiKey: "goog-secret",
      byoKey: "byo-secret",
      byoProxy: "http://proxy.local:7890",
      extra: {
        "x-ide-byo-key": "byo-extra",
        "x-openlumind-token": "local-secret",
        "x-custom": "keep-me",
      },
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "https://gateway.example/api/models");
    assert.equal(calls[0].init.redirect, "manual");
    const first = normalizeHeaders(calls[0].init.headers);
    assert.equal(first.authorization, "Bearer top-secret");
    assert.equal(first["x-api-key"], "api-secret");
    assert.equal(first["x-ide-byo-key"], "byo-extra");

    assert.equal(calls[1].url, "https://other.example/v1/models");
    assert.equal(calls[1].init.redirect, "manual");
    const second = normalizeHeaders(calls[1].init.headers);
    for (const stripped of [
      "authorization",
      "proxy-authorization",
      "cookie",
      "x-api-key",
      "x-goog-api-key",
      "x-ide-byo-key",
      "x-ide-byo-proxy",
      "x-openlumind-token",
      "x-ide-project-root",
      "x-ide-context-events",
      "x-ide-session-id",
      "x-mse",
    ]) {
      assert.equal(second[stripped], undefined, `${stripped} 不得跨源携带`);
    }
    assert.equal(second.accept, "application/json");
    assert.equal(second["x-custom"], "keep-me");
  });

  test("同源重定向保留私有头与方法，相对 Location 正确解析", async () => {
    const calls = [];
    const client = new GatewayClient({
      baseUrl: "https://gateway.example",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        if (calls.length === 1) {
          return redirectResponse(307, "/v1/models-v2");
        }
        return jsonResponse({ object: "list", data: [] });
      },
    });

    await client.listModels({ authorization: "Bearer same-origin", apiKey: "k-1" });

    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, "https://gateway.example/v1/models-v2");
    const second = normalizeHeaders(calls[1].init.headers);
    assert.equal(second.authorization, "Bearer same-origin");
    assert.equal(second["x-api-key"], "k-1");
  });

  test("307/308 保留 POST 方法与 body；跨源仍剥离私有头", async () => {
    const calls = [];
    const client = new GatewayClient({
      baseUrl: "https://gateway.example",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        if (calls.length === 1) {
          return redirectResponse(307, "https://other.example/api/custom-models");
        }
        return jsonResponse({ ok: true });
      },
    });

    await client.upsertCustomModel({ id: "m1", name: "model" }, undefined);

    assert.equal(calls.length, 2);
    assert.equal(calls[1].init.method, "POST");
    assert.equal(calls[1].init.body, JSON.stringify({ id: "m1", name: "model" }));
    const second = normalizeHeaders(calls[1].init.headers);
    assert.equal(second["content-type"], "application/json");
    assert.equal(second.authorization, undefined);
    assert.equal(second["x-api-key"], undefined);
  });

  test("302/303 将 POST 改写为 GET 并丢弃 body 与 content-type", async () => {
    const calls = [];
    const client = new GatewayClient({
      baseUrl: "https://gateway.example",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        if (calls.length === 1) {
          return redirectResponse(302, "https://other.example/api/custom-models");
        }
        return jsonResponse({ ok: true });
      },
    });

    await client.upsertCustomModel({ id: "m1" });

    assert.equal(calls.length, 2);
    assert.equal(calls[1].init.method, "GET");
    assert.equal(calls[1].init.body, undefined);
    const second = normalizeHeaders(calls[1].init.headers);
    assert.equal(second["content-type"], undefined);
    assert.equal(second.authorization, undefined);

    const pure = resolveGatewayRedirect({
      currentUrl: "https://gateway.example/x",
      status: 303,
      location: "/y",
      method: "PUT",
      headers: { authorization: "Bearer same", "content-type": "text/plain" },
      body: "payload",
    });
    assert.equal(pure.method, "GET");
    assert.equal(pure.body, undefined);
    assert.equal(pure.crossOrigin, false);
    assert.equal(pure.headers.authorization, "Bearer same");
    assert.equal(pure.headers["content-type"], undefined);
  });

  test("本地网关坚持 redirect:error，遇到 302 不跟随也不外发", async () => {
    const calls = [];
    const client = new GatewayClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return redirectResponse(302, "https://other.example/steal");
      },
    });

    await assert.rejects(() => client.health(), isReason("local_redirect_refused"));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.redirect, "error");
  });

  test("非法协议、带凭据/密钥的 Location 与缺 Location 均 fail-closed", async () => {
    const cases = [
      ["javascript:alert(1)", "invalid_redirect_protocol"],
      ["https://other.example/next?token=leak", "secret_in_url_query"],
      ["https://user:pass@other.example/next", "secret_in_url_userinfo"],
      ["https://other.example/next?q=[REDACTED_VALUE]", "redacted_in_url"],
    ];
    for (const [location, reason] of cases) {
      const calls = [];
      const client = new GatewayClient({
        baseUrl: "https://gateway.example",
        fetch: async (url, init) => {
          calls.push({ url: String(url), init });
          return redirectResponse(302, location);
        },
      });
      await assert.rejects(() => client.listModels(), isReason(reason));
      assert.equal(calls.length, 1, `${location} 不得触发第二次请求`);
    }

    const missingCalls = [];
    const missingClient = new GatewayClient({
      baseUrl: "https://gateway.example",
      fetch: async (url, init) => {
        missingCalls.push({ url: String(url), init });
        return redirectResponse(302);
      },
    });
    await assert.rejects(() => missingClient.listModels(), isReason("redirect_missing_location"));
    assert.equal(missingCalls.length, 1);
  });

  test("重定向次数超过上限时停止，不无限跟随", async () => {
    const calls = [];
    const client = new GatewayClient({
      baseUrl: "https://gateway.example",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return redirectResponse(302, "https://gateway.example/loop");
      },
    });

    await assert.rejects(() => client.listModels(), isReason("too_many_redirects"));
    assert.equal(calls.length, MAX_GATEWAY_REDIRECTS + 1);
  });

  test("不可检查的 opaqueredirect 与加密 MSE 跨源重定向均拒绝", async () => {
    let opaqueCalls = 0;
    const opaqueClient = new GatewayClient({
      baseUrl: "https://gateway.example",
      fetch: async () => {
        opaqueCalls += 1;
        return {
          type: "opaqueredirect",
          status: 0,
          statusText: "",
          ok: false,
          headers: new Headers(),
          body: null,
        };
      },
    });
    await assert.rejects(() => opaqueClient.listModels(), isReason("redirect_uninspectable"));
    assert.equal(opaqueCalls, 1);

    let encryptedCalls = 0;
    const encryptedClient = new GatewayClient({
      baseUrl: "https://gateway.example",
      fetch: async (url, init) => {
        encryptedCalls += 1;
        return redirectResponse(302, "https://other.example/v1/messages");
      },
      mseAdapter: {
        async sealRequest({ headers, body }) {
          return {
            headers: { ...headers, "x-mse": "1" },
            body: JSON.stringify({ sealed: body }),
          };
        },
      },
    });
    await assert.rejects(
      () =>
        encryptedClient.consultAdvisor(
          { messages: [{ role: "user", content: "hi" }] },
          { authorization: "Bearer mse-secret" },
        ),
      isReason("cross_origin_redirect_encrypted"),
    );
    assert.equal(encryptedCalls, 1);
  });

  test("私有头判定覆盖认证、x-ide-*、x-openlumind-* 与 x-mse*", () => {
    for (const name of [
      "Authorization",
      "Proxy-Authorization",
      "Cookie",
      "X-Api-Key",
      "X-Goog-Api-Key",
      "x-ide-byo-key",
      "x-ide-project-root",
      "x-openlumind-token",
      "x-mse-k",
    ]) {
      assert.equal(isPrivateGatewayHeader(name), true, `${name} 应视为私有头`);
    }
    for (const name of ["accept", "content-type", "user-agent", "x-custom"]) {
      assert.equal(isPrivateGatewayHeader(name), false, `${name} 不应被剥离`);
    }
    const stripped = stripPrivateHeadersForCrossOrigin({
      Authorization: "Bearer x",
      "X-IDE-BYO-KEY": "k",
      Accept: "application/json",
    });
    assert.deepEqual(stripped, { Accept: "application/json" });
  });
});
