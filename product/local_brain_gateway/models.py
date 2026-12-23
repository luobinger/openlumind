"""Custom-model registry; managed builds keep upstream keys in a 0600 local vault.

The client always calls the local gateway. Developer mode retains the original
seed and env-routing behaviour; managed mode never seeds a model or upstream.
"""
from __future__ import annotations
import copy
import ipaddress
import json
import math
import os
import socket
import threading
import uuid
from urllib.parse import urlsplit

import credentials

APPDATA = os.environ.get("OPENLUMIND_APPDATA", os.path.expanduser("~/Library/Application Support/ai.openlumind"))
STORE = os.environ.get("OPENLUMIND_MODELS_JSON", os.path.join(APPDATA, "custom-models.json"))
PROVIDERS = {"openai", "anthropic", "xai", "xai_responses"}
MANAGED_SESSION_PLACEHOLDER = "openlumind-managed-session"
_LOCK = threading.RLock()
LOCAL_MODEL_PORTS = (11434, 1234, 8000, 8080, 1337)


async def discover_local_models(client_factory=None) -> list[dict]:
    import asyncio
    import httpx
    factory = client_factory or httpx.AsyncClient

    async def probe(port):
        base = f"http://127.0.0.1:{port}/v1"
        try:
            async with factory(timeout=1.5, trust_env=False, follow_redirects=False) as client:
                response = await client.get(base + "/models")
                if response.status_code != 200:
                    return []
                data = response.json()
                rows = data.get("data", [])
                return [{"id": f"custom:local-{port}-{row['id']}", "name": row["id"],
                         "group": f"本机 :{port}", "baseUrl": base, "protocol": "openai"}
                        for row in rows if isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"].strip()]
        except (httpx.HTTPError, ValueError, TypeError, AttributeError):
            return []

    return [item for group in await asyncio.gather(*(probe(port) for port in LOCAL_MODEL_PORTS)) for item in group]


def provider_preferences(raw):
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("provider 必须是对象")
    out = {"allow_fallbacks": raw.get("allow_fallbacks", True), "data_collection": raw.get("data_collection", "deny")}
    if not isinstance(out["allow_fallbacks"], bool) or out["data_collection"] not in ("deny", "allow"):
        raise ValueError("provider 偏好无效")
    order = raw.get("order", [])
    if not isinstance(order, list) or len(order) > 32 or any(not isinstance(name, str) or not name.strip() for name in order):
        raise ValueError("provider.order 必须是供应商名称数组")
    out["order"] = list(dict.fromkeys(name.strip() for name in order))
    return out


def prefer_responses(entry):
    return entry.get("protocol", "openai") == "openai" and entry.get("responsesFirst", True) is not False

DEFAULT_MODEL = {
    "id": "custom:magpie-local", "group": "magpie",
    "name": os.environ.get("UPSTREAM_MODEL", "grok/grok-4.7@500k"),
    "baseUrl": "http://127.0.0.1:8787",
    "apiKey": os.environ.get("UPSTREAM_KEY", "magpie"),
    "protocol": "openai", "reportedContext": 400000,
}


def managed() -> bool:
    return os.environ.get("OPENLUMIND_MANAGED_RUNTIME") == "1"


def _local_base() -> str:
    return "http://127.0.0.1:" + os.environ.get("PORT", "8787")


def _is_loopback_host(host: str) -> bool:
    if host in {"localhost", "localhost.", "0.0.0.0"}:
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    if ip.is_loopback or ip.is_unspecified:
        return True
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return ip.ipv4_mapped.is_loopback or ip.ipv4_mapped.is_unspecified
    return False


def is_gateway_url(base: str) -> bool:
    try:
        parts = urlsplit(str(base or "").strip())
        port = parts.port
    except ValueError:
        return False
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        return False
    if not _is_loopback_host(parts.hostname.strip().lower()):
        return False
    if port is None:
        port = 80 if parts.scheme == "http" else 443
    try:
        gw_port = int(os.environ.get("PORT", "8787"))
    except ValueError:
        gw_port = 8787
    return port == gw_port


_is_gateway = is_gateway_url


def is_blocked_metadata_host(host: str) -> bool:
    """拦截云元数据地址及 IPv4/IPv6 link-local（如 169.254.169.254、fd00:ec2::254、fe80::/10）。"""
    h = (host or "").strip().lower().rstrip(".")
    if h == "169.254.169.254":
        return True
    try:
        ip = ipaddress.ip_address(h)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return str(ip) in {"169.254.169.254", "fd00:ec2::254"} or ip.is_link_local


def _resolve_host_ips(host: str) -> list[str]:
    """解析非字面量域名对应的 IP 列表，用于拦 DNS 指向元数据/link-local；离线不可解析时返回空。"""
    h = (host or "").strip().lower().rstrip(".")
    if not h or h == "localhost":
        return []
    try:
        ipaddress.ip_address(h)
        return []
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(h, None, type=socket.SOCK_STREAM)
    except OSError:
        return []
    ips: list[str] = []
    for info in infos:
        addr = info[4][0] if info and len(info) > 4 and info[4] else ""
        if addr and addr not in ips:
            ips.append(addr)
    return ips


_IPV4_PRIVATE_NETWORKS = (
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("172.16.0.0/12"),
    ipaddress.IPv4Network("192.168.0.0/16"),
    ipaddress.IPv4Network("100.64.0.0/10"),
)
_IPV6_ULA = ipaddress.IPv6Network("fc00::/7")


def _is_private_or_loopback_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if ip.is_unspecified or ip.is_link_local or ip.is_multicast:
        return False
    if isinstance(ip, ipaddress.IPv4Address):
        return ip.is_loopback or any(ip in net for net in _IPV4_PRIVATE_NETWORKS)
    return ip.is_loopback or (ip in _IPV6_ULA and str(ip) != "fd00:ec2::254")


def _is_plaintext_http_allowed(hostname: str, resolved_ips: list[str]) -> bool:
    """只允许本机回环与内网私网地址使用明文 HTTP；公网地址必须走 HTTPS。"""
    h = (hostname or "").strip().lower().rstrip(".")
    if not h:
        return False
    try:
        ip = ipaddress.ip_address(h)
        return _is_private_or_loopback_ip(ip)
    except ValueError:
        pass
    if h == "localhost" or h.endswith(".localhost"):
        return True
    if resolved_ips:
        for raw_ip in resolved_ips:
            try:
                if not _is_private_or_loopback_ip(ipaddress.ip_address(raw_ip)):
                    return False
            except ValueError:
                return False
        return True
    return h.endswith(".local") or "." not in h


def is_private_or_loopback_base(base: str) -> bool:
    """判断上游基址是否属于本机回环或内网私网地址（允许无 API Key 本地服务，如 Ollama/llama.cpp）。"""
    cleaned = str(base or "").strip()
    if not cleaned:
        return False
    try:
        parts = urlsplit(cleaned)
    except ValueError:
        return False
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        return False
    if is_blocked_metadata_host(parts.hostname):
        return False
    resolved_ips = _resolve_host_ips(parts.hostname)
    if any(is_blocked_metadata_host(ip) for ip in resolved_ips):
        return False
    return _is_plaintext_http_allowed(parts.hostname, resolved_ips)


def validate_proxy_url(raw) -> str:
    """校验并规范化模型级可选 HTTP(S) 代理地址；禁止控制字符、内嵌凭据、元数据地址与本机网关自循环。"""
    if raw is None:
        return ""
    if not isinstance(raw, str):
        raise ValueError("代理地址必须是字符串")
    cleaned = raw.strip()
    if not cleaned:
        return ""
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F or ch.isspace() for ch in cleaned):
        raise ValueError("代理地址包含非法空白或控制字符")
    if "://" not in cleaned:
        cleaned = "http://" + cleaned
    try:
        parts = urlsplit(cleaned)
        port = parts.port
    except ValueError:
        raise ValueError("代理地址无效，请填写合法的 HTTP(S) 代理地址（如 http://127.0.0.1:7890）") from None
    if parts.scheme not in {"http", "https"} or not parts.hostname or port == 0:
        raise ValueError("代理地址必须是合法的 HTTP(S) URL（如 http://127.0.0.1:7890）")
    if (
        parts.username is not None
        or parts.password is not None
        or parts.query
        or parts.fragment
        or parts.path not in {"", "/"}
    ):
        raise ValueError("代理地址不能包含账号密码、路径、查询参数或片段")
    if is_gateway_url(cleaned):
        raise ValueError("代理地址不能指向本机网关")
    if is_blocked_metadata_host(parts.hostname):
        raise ValueError("代理地址禁止指向云元数据地址")
    for resolved_ip in _resolve_host_ips(parts.hostname):
        if is_blocked_metadata_host(resolved_ip):
            raise ValueError("代理地址禁止指向云元数据地址")
    return cleaned.rstrip("/")


def validate_upstream_base(
    base: str,
    *,
    https_only: bool = False,
    strip_models_suffix: bool = False,
) -> str:
    """校验并规范化上游基址：禁止内嵌凭据/查询/片段、云元数据地址与公网明文 HTTP。"""
    cleaned = str(base or "").strip().rstrip("/")
    if strip_models_suffix and cleaned.endswith("/models"):
        cleaned = cleaned[: -len("/models")].rstrip("/")
    try:
        parts = urlsplit(cleaned)
        port = parts.port
    except ValueError:
        raise ValueError("上游地址无效") from None
    allowed_schemes = {"https"} if https_only else {"http", "https"}
    if parts.scheme not in allowed_schemes or not parts.hostname or port == 0:
        raise ValueError(
            "上游地址必须是合法的 HTTPS URL" if https_only else "上游地址必须是合法的 HTTP(S) URL"
        )
    if parts.username is not None or parts.password is not None or parts.query or parts.fragment:
        raise ValueError("上游地址不能包含账号、查询参数或片段")
    if is_blocked_metadata_host(parts.hostname):
        raise ValueError("禁止访问云元数据地址")
    resolved_ips = _resolve_host_ips(parts.hostname)
    for resolved_ip in resolved_ips:
        if is_blocked_metadata_host(resolved_ip):
            raise ValueError("禁止访问云元数据地址")
    if parts.scheme == "http" and not _is_plaintext_http_allowed(parts.hostname, resolved_ips):
        raise ValueError("公网模型地址必须使用 HTTPS，禁止明文 HTTP 传输密钥")
    return cleaned.rstrip("/")


def _upstream_base(base: str) -> str:
    """拒绝 URL 内嵌密钥与云元数据地址：地址会回显设置页，不能含 userinfo/query。"""
    return validate_upstream_base(base)


def _empty() -> dict:
    if managed():
        return {"items": [], "active": ""}
    return {"items": [dict(DEFAULT_MODEL)], "active": DEFAULT_MODEL["id"]}


def _load_unlocked() -> dict:
    try:
        with open(STORE, encoding="utf-8") as source:
            data = json.load(source)
        if not isinstance(data, dict) or not isinstance(data.get("items"), list):
            raise ValueError("模型注册表格式无效")
        if not all(isinstance(item, dict) for item in data["items"]):
            raise ValueError("模型注册表条目格式无效")
    except FileNotFoundError:
        return _empty()
    except (OSError, ValueError):
        if managed():
            raise ValueError("模型注册表无法读取，请恢复配置备份") from None
        return _empty()
    return _migrate(data) if managed() else data


def _save(data: dict):
    """独立临时文件与 0600 权限；原子替换前失败不触碰原注册表。"""
    os.makedirs(os.path.dirname(os.path.abspath(STORE)), exist_ok=True)
    tmp = STORE + "." + uuid.uuid4().hex + ".tmp"
    try:
        with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as target:
            json.dump(data, target, ensure_ascii=False, indent=2)
            target.flush()
            os.fsync(target.fileno())
        os.replace(tmp, STORE)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def _backup() -> str:
    backup = STORE + ".legacy-" + uuid.uuid4().hex + ".bak"
    with open(STORE, "rb") as source:
        raw = source.read()
    with os.fdopen(os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as target:
        target.write(raw)
        target.flush()
        os.fsync(target.fileno())
    return backup


def _legacy_route(item):
    base = str(item.get("upstreamBase") or item.get("baseUrl") or "").strip()
    if not base or _is_gateway(base):
        return ""
    return _upstream_base(base)


def _migrate(data):
    """只迁移已确认真实路由的旧键；本机访问口令不能猜成云端密钥。"""
    migrated = copy.deepcopy(data)
    candidates = []
    for item in migrated["items"]:
        if item.get("credentialRef"):
            continue
        secret = item.get("upstreamKey") or item.get("apiKey")
        if secret and (base := _legacy_route(item)):
            candidates.append((item, base, secret))
    if not candidates:
        return data
    backup = _backup()
    created = []
    try:
        for item, base, secret in candidates:
            ref = credentials.store(secret)
            created.append(ref)
            item["credentialRef"] = ref
            item["upstreamBase"] = base
            item["baseUrl"] = _local_base()
            item.pop("upstreamKey", None)
            item.pop("apiKey", None)
        _save(migrated)
    except Exception:
        for ref in created:
            credentials.remove(ref)
        raise
    try:
        if backup and os.path.exists(backup):
            os.unlink(backup)
    except OSError:
        pass
    return migrated


def list_models() -> dict:
    with _LOCK:
        return _load_unlocked()


def update_model(model: dict) -> dict:
    with _LOCK:
        return _update_unlocked(model)


def _parse_optional_context(model: dict, old: dict, field: str) -> int | None:
    """解析可选上下文字段：显式传 null/空串则清除，未传则保留旧值，绝不把缺省值伪造成 200000。"""
    if field in model:
        raw = model.get(field)
        if raw is None or (isinstance(raw, str) and not raw.strip()):
            return None
        if isinstance(raw, bool):
            raise ValueError(f"{field} 必须是正整数")
        try:
            val = int(raw)
        except (TypeError, ValueError):
            raise ValueError(f"{field} 必须是正整数") from None
        if val <= 0:
            raise ValueError(f"{field} 必须是正整数")
        return val
    prev = old.get(field)
    if prev is None or isinstance(prev, bool):
        return None
    try:
        val = int(prev)
    except (TypeError, ValueError):
        return None
    return val if val > 0 else None


def _price_num(raw, *, lo: float = 0.0, hi: float = 10000.0) -> float | None:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    if isinstance(raw, bool):
        return None
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(val) or val < lo or val > hi:
        return None
    return int(val) if val.is_integer() else val


def _sanitize_price(raw) -> dict | None:
    """与前端 package chunk 的 sn() 对齐的价格结构校验。"""
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("price 必须是对象")
    mode = raw.get("mode")
    if mode == "free":
        return {"mode": "free"}
    if mode == "per_call":
        per_call = _price_num(raw.get("perCall"))
        if per_call is None:
            raise ValueError("price.perCall 必须为 0..10000 之间的有限数字")
        return {"mode": "per_call", "perCall": per_call}
    in_price = _price_num(raw.get("in"))
    out_price = _price_num(raw.get("out"))
    if in_price is None or out_price is None:
        raise ValueError("price.in/out 必须为 0..10000 之间的有限数字")
    out: dict = {
        "in": in_price,
        "out": out_price,
        "cacheRead": _price_num(raw.get("cacheRead")),
        "cacheWrite": _price_num(raw.get("cacheWrite")),
    }
    mul = _price_num(raw.get("mul"), lo=0.0, hi=100.0)
    if mul is not None and mul > 0:
        out["mul"] = mul
    return out


def _update_unlocked(model: dict) -> dict:
    if not isinstance(model, dict):
        raise ValueError("模型配置必须是对象")
    mid = str(model.get("id") or "").strip()
    if not mid:
        raise ValueError("id required")
    mid = mid if mid.startswith("custom:") else "custom:" + mid
    data = _load_unlocked()
    old = next((item for item in data["items"] if item.get("id") == mid), {})
    raw_base = str(model.get("baseUrl") or old.get("baseUrl") or "").strip()
    if not raw_base:
        raise ValueError("baseUrl required")
    raw_base = _upstream_base(raw_base)
    upstream = str(model.get("upstreamBase") or old.get("upstreamBase") or "").strip()
    if not _is_gateway(raw_base):
        upstream = raw_base
    if upstream:
        upstream = _upstream_base(upstream)
    if managed() and (not upstream or _is_gateway(upstream)):
        raise ValueError("请填写真实云端模型地址，不能使用本机网关地址")
    proto = str(model.get("protocol") or old.get("protocol") or "openai").strip().lower()
    if proto == "xai":
        proto = "xai_responses"
    if proto not in PROVIDERS:
        if managed():
            raise ValueError("不支持的模型协议")
        proto = "openai"
    reported_ctx = _parse_optional_context(model, old, "reportedContext")
    user_ctx = _parse_optional_context(model, old, "context")
    if "price" in model:
        price = _sanitize_price(model.get("price"))
    else:
        price = old.get("price") if isinstance(old.get("price"), dict) else None
    if "proxy" in model:
        proxy = validate_proxy_url(model.get("proxy"))
    else:
        proxy = str(old.get("proxy") or "").strip()
    if "group" in model:
        group_name = str(model.get("group") or "").strip() or "自定义模型"
    else:
        group_name = str(old.get("group") or "自定义模型").strip() or "自定义模型"
    item = {
        "id": mid, "group": group_name,
        "name": str(model.get("name") or old.get("name") or mid).strip(),
        "baseUrl": _local_base(), "protocol": proto,
    }
    if reported_ctx is not None:
        item["reportedContext"] = reported_ctx
    if user_ctx is not None:
        item["context"] = user_ctx
    if price is not None:
        item["price"] = price
    if proxy:
        item["proxy"] = proxy
    if upstream:
        item["upstreamBase"] = upstream
    if "upstreamModel" in model:
        upstream_model = str(model.get("upstreamModel") or "").strip()
    else:
        upstream_model = str(old.get("upstreamModel") or "").strip()
    if upstream_model:
        item["upstreamModel"] = upstream_model
    provider = provider_preferences(model.get("provider", old.get("provider")))
    if provider is not None:
        item["provider"] = provider
    for field in ("responsesFirst", "advisor"):
        value = model.get(field, old.get(field))
        if value is not None:
            if not isinstance(value, bool):
                raise ValueError(field + " 必须是布尔值")
            item[field] = value
    group_ratio = model.get("groupRatio", old.get("groupRatio"))
    if group_ratio is not None:
        ratio = _price_num(group_ratio, hi=100)
        if ratio is None or ratio <= 0:
            raise ValueError("groupRatio 必须是 0..100 的正数")
        item["groupRatio"] = ratio
    return _commit_model(data, old, item, model)


def _find_reusable_credential_ref(items: list[dict], upstream: str, group: str, *, exclude_id: str) -> str:
    """同组编辑新增模型时，表单回显占位符不传真密钥；按同 upstreamBase（优先同 group）安全复用已有有效凭据。"""
    norm_base = str(upstream or "").strip().rstrip("/")
    if not norm_base:
        return ""
    same_group: list[str] = []
    same_base: list[str] = []
    for entry in items:
        if not isinstance(entry, dict) or entry.get("id") == exclude_id:
            continue
        if str(entry.get("upstreamBase") or "").strip().rstrip("/") != norm_base:
            continue
        ref = entry.get("credentialRef")
        if not ref or not isinstance(ref, str):
            continue
        if str(entry.get("group") or "").strip() == str(group or "").strip():
            same_group.append(ref)
        else:
            same_base.append(ref)
    seen: set[str] = set()
    for ref in (*same_group, *same_base):
        if ref in seen:
            continue
        seen.add(ref)
        try:
            if credentials.read(ref):
                return ref
        except Exception:
            continue
    return ""


def _commit_model(data, old, item, model):
    """先准备新凭据，再提交 JSON，最后回收旧引用；未填密钥保持原值，同组新增安全复用，公网禁止空壳。"""
    secret = str(model.get("upstreamKey") or model.get("apiKey") or "").strip()
    if managed() and secret in {os.environ.get("OPENLUMIND_RUNTIME_TOKEN", ""), MANAGED_SESSION_PLACEHOLDER}:
        secret = ""
    clear = model.get("clearUpstreamKey") is True
    if clear and secret:
        raise ValueError("不能同时设置和清空上游密钥")
    original = copy.deepcopy(data)
    new_ref = None
    old_ref = old.get("credentialRef")
    if managed():
        if secret:
            new_ref = credentials.store(secret)
            item["credentialRef"] = new_ref
        elif old_ref and not clear:
            item["credentialRef"] = old_ref
        elif not clear:
            reusable_ref = _find_reusable_credential_ref(
                data["items"],
                item.get("upstreamBase") or "",
                item.get("group") or "",
                exclude_id=item["id"],
            )
            if reusable_ref:
                item["credentialRef"] = reusable_ref
        if not clear and not item.get("credentialRef") and not is_private_or_loopback_base(item.get("upstreamBase") or ""):
            raise ValueError("公网模型必须填写 API 密钥，不能保存空密钥配置")
    else:
        item["apiKey"] = str(model.get("apiKey") or old.get("apiKey") or "")
        key = str(model.get("upstreamKey") or old.get("upstreamKey") or "")
        # 云地址 + apiKey 是设置页的普通输入；开发路由也不能丢掉真实密钥。
        if not key and not _is_gateway(str(model.get("baseUrl") or _local_base())):
            key = secret
        if key and not clear:
            item["upstreamKey"] = key
        if old_ref and not clear:
            item["credentialRef"] = old_ref
    data["items"] = [item if entry.get("id") == item["id"] else entry for entry in data["items"]]
    if not old:
        data["items"].append(item)
    if managed() and not data.get("active"):
        data["active"] = item["id"]
    try:
        _save(data)
    except Exception:
        if new_ref:
            credentials.remove(new_ref)
        raise
    if managed() and old_ref and old_ref not in {entry.get("credentialRef") for entry in data["items"]}:
        try:
            credentials.remove(old_ref)
        except Exception:
            # OS deletion failures retain the old item; restore its JSON reference.
            _save(original)
            if new_ref:
                credentials.remove(new_ref)
            raise
    return item


def set_active(model_id: str) -> dict:
    with _LOCK:
        data = _load_unlocked()
        if model_id not in [item.get("id") for item in data["items"]]:
            raise ValueError("unknown model id")
        data["active"] = model_id
        _save(data)
        return data


def remove_model(model_id: str) -> dict:
    with _LOCK:
        data = _load_unlocked()
        original = copy.deepcopy(data)
        removed = [item for item in data["items"] if item.get("id") == model_id]
        data["items"] = [item for item in data["items"] if item.get("id") != model_id]
        if data.get("active") == model_id:
            data["active"] = data["items"][0]["id"] if data["items"] else ""
        _save(data)
        # Commit first: a failed file write must not destroy a still-live key.
        if managed():
            remaining = {item.get("credentialRef") for item in data["items"]}
            for item in removed:
                ref = item.get("credentialRef")
                if ref and ref not in remaining:
                    try:
                        credentials.remove(ref)
                    except Exception:
                        _save(original)
                        raise
        return data


def active_model() -> dict:
    with _LOCK:
        data = _load_unlocked()
        for item in data["items"]:
            if item.get("id") == data.get("active"):
                return item
        return data["items"][0] if data["items"] else ({} if managed() else dict(DEFAULT_MODEL))


def find_by_name(name: str) -> dict | None:
    """Match display name: the client replaces custom:id before sending body.model."""
    if not name:
        return None
    with _LOCK:
        return next((item for item in _load_unlocked()["items"] if item.get("name") == name), None)


def resolve_upstream_key(entry: dict) -> str:
    """Internal forwarder only; a missing/locked key raises, never falls back."""
    if entry.get("credentialRef"):
        return credentials.read(entry["credentialRef"])
    if managed():
        return ""
    return str(entry.get("upstreamKey") or "")


def redact(item: dict) -> dict:
    """Client view keeps editable routing metadata, never a cloud API key."""
    hidden = {"apiKey", "upstreamKey", "credentialRef"}
    if not managed():
        hidden.add("upstreamBase")  # Old developer UI contract.
    out = {key: value for key, value in item.items() if key not in hidden}
    out["apiKey"] = MANAGED_SESSION_PLACEHOLDER if managed() else ""
    out["hasUpstream"] = bool(item.get("upstreamBase"))
    out["hasUpstreamKey"] = bool(item.get("credentialRef") or item.get("upstreamKey"))
    return out


def redacted_list() -> dict:
    with _LOCK:
        data = _load_unlocked()
        return {"items": [redact(item) for item in data["items"]], "active": data.get("active")}
