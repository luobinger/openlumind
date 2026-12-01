"""macOS Keychain adapter. Secrets never cross a subprocess/argv boundary."""
from __future__ import annotations

import sys
import uuid
from keyring.errors import KeyringError

SERVICE = "ai.openlumind.model-credentials"
PREFIX = "model:"


class CredentialError(RuntimeError):
    """Safe to show to users: messages contain no credential values."""


class MacOSKeychain:
    """显式选系统钥匙串，避免自动发现第三方后端改变密钥存储位置。"""

    def __init__(self):
        if sys.platform != "darwin":
            raise CredentialError("上游密钥存储需要 macOS 钥匙串")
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
        _backend = MacOSKeychain()
    return _backend


def _validate_ref(ref):
    if not isinstance(ref, str) or not ref.startswith(PREFIX):
        raise CredentialError("无效的模型凭据引用")
    try:
        uuid.UUID(ref[len(PREFIX):])
    except (ValueError, AttributeError):
        raise CredentialError("无效的模型凭据引用") from None


def read(ref):
    """不存在不能当作空密钥，否则一次钥匙串故障会变成匿名请求。"""
    _validate_ref(ref)
    value = backend().get(ref)
    if value is None:
        raise CredentialError("模型密钥在钥匙串中不存在，请重新设置")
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
            raise CredentialError("钥匙串写入校验失败")
    except Exception:
        try:
            remove(ref)
        except Exception:
            raise CredentialError("钥匙串写入失败，临时凭据清理失败") from None
        raise CredentialError("钥匙串写入失败，原模型配置未修改") from None
    return ref
