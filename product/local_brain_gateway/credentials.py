"""上游模型密钥的本地存储。

为什么不再用系统钥匙串：网关是 PyInstaller onefile 打包的，启动时会把自身
解包到 /var/folders/.../_MEIxxxx/ 下的临时副本，真正执行读取的是那个副本。
macOS 钥匙串的 ACL「始终允许」记的是申请访问的二进制身份，而该副本每次启动
路径都不同（授权弹窗里显示的就是通用 exec 图标），授权因此永远记不住——表现
就是每发一次对话请求弹一次「openlumind-brain 想要访问你的钥匙串中的密钥」。

改用同用户 0600 的本地文件：安全边界与「钥匙串条目允许所有应用访问」相同
（本机同用户的进程本来就能读），但没有任何交互弹窗。旧版本写进钥匙串的条目
仍留在系统里，read() 在文件里找不到对应引用时会尝试读一次并迁移过来；读不到
就要求重新设置，绝不把「读失败」当成空密钥。
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import uuid

from keyring.errors import KeyringError

SERVICE = "ai.openlumind.model-credentials"
PREFIX = "model:"

APPDATA = os.environ.get(
    "OPENLUMIND_APPDATA",
    os.path.expanduser("~/Library/Application Support/ai.openlumind"),
)
STORE = os.environ.get("OPENLUMIND_CREDENTIALS_JSON", os.path.join(APPDATA, "model-credentials.json"))
_LOCK = threading.RLock()


class CredentialError(RuntimeError):
    """Safe to show to users: messages contain no credential values."""


def _validate_ref(ref):
    if not isinstance(ref, str) or not ref.startswith(PREFIX):
        raise CredentialError("无效的模型凭据引用")
    try:
        uuid.UUID(ref[len(PREFIX):])
    except (ValueError, AttributeError):
        raise CredentialError("无效的模型凭据引用") from None


class FileVault:
    """一张 ref→secret 的 JSON 表；0600，原子替换。"""

    def _load(self) -> dict:
        try:
            with open(STORE, encoding="utf-8") as source:
                data = json.load(source)
            if not isinstance(data, dict):
                raise ValueError
        except FileNotFoundError:
            return {}
        except (OSError, ValueError):
            # 文件坏了不能静默当成「没有密钥」——那样会把存储故障伪装成 401。
            raise CredentialError("模型密钥文件无法读取，请重新设置模型密钥") from None
        return {str(key): str(value) for key, value in data.items()}

    def _save(self, data: dict):
        directory = os.path.dirname(STORE) or "."
        os.makedirs(directory, exist_ok=True)
        fd, temp = tempfile.mkstemp(dir=directory, prefix=".credentials-", suffix=".json")
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as sink:
                json.dump(data, sink)
            os.replace(temp, STORE)
        except BaseException:
            try:
                os.unlink(temp)
            except OSError:
                pass
            raise

    def get(self, ref):
        with _LOCK:
            return self._load().get(ref)

    def set(self, ref, value):
        with _LOCK:
            data = self._load()
            data[ref] = value
            self._save(data)

    def delete(self, ref):
        with _LOCK:
            data = self._load()
            if ref not in data:
                return
            del data[ref]
            self._save(data)


class MacOSKeychain:
    """只在迁移旧条目时使用；显式选后端，避免自动发现改变读取位置。"""

    def __init__(self):
        if sys.platform != "darwin":
            raise CredentialError("旧版模型密钥存储在 macOS 钥匙串中")
        from keyring.backends.macOS import Keyring
        self.keyring = Keyring()

    def get(self, ref):
        try:
            return self.keyring.get_password(SERVICE, ref)
        except KeyringError:
            raise CredentialError("钥匙串读取失败，请检查系统权限") from None

    def set(self, ref, value):
        try:
            self.keyring.set_password(SERVICE, ref, value)
        except KeyringError:
            raise CredentialError("钥匙串写入失败，请检查系统权限") from None

    def delete(self, ref):
        # 回滚允许引用尚未写入；其余错误不能当作“不存在”吞掉。
        if self.get(ref) is None:
            return
        try:
            self.keyring.delete_password(SERVICE, ref)
        except KeyringError:
            raise CredentialError("钥匙串删除失败，请检查系统权限") from None


_backend = None


def backend():
    global _backend
    if _backend is None:
        _backend = FileVault()
    return _backend


def _migrate_from_keychain(ref):
    """读一次旧条目；失败返回 None，绝不把故障变成匿名请求。"""
    if sys.platform != "darwin":
        return None
    try:
        return MacOSKeychain().get(ref)
    except (CredentialError, ImportError, OSError):
        return None


def read(ref):
    """不存在不能当作空密钥，否则一次存储故障会变成匿名请求。"""
    _validate_ref(ref)
    store_backend = backend()
    value = store_backend.get(ref)
    # 只对默认文件后端做一次旧条目迁移；测试/替换后端时不碰真实钥匙串。
    if value is None and isinstance(store_backend, FileVault):
        value = _migrate_from_keychain(ref)
        if value is not None:
            store_backend.set(ref, value)
    if value is None:
        raise CredentialError("模型密钥不存在，请重新设置模型密钥")
    return value


def remove(ref):
    _validate_ref(ref)
    backend().delete(ref)


def store(secret):
    """新引用先写后读；不覆盖旧引用，JSON 提交失败时仍能恢复原模型。"""
    ref = PREFIX + str(uuid.uuid4())
    try:
        backend().set(ref, secret)
        if read(ref) != secret:
            raise CredentialError("模型密钥写入校验失败")
    except Exception:
        try:
            remove(ref)
        except Exception:
            raise CredentialError("模型密钥写入失败，临时凭据清理失败") from None
        raise CredentialError("模型密钥写入失败，原模型配置未修改") from None
    return ref
