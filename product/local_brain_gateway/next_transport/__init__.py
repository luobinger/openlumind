"""Standalone transport envelope and wire-protocol modules for OpenLumind Next.

Contract source of truth:
- Desktop host `mse.rs` (AES-256-GCM framing & AAD construction)
- Desktop host `protocol.rs` (OpenAI / Anthropic / xAI Responses translation)

Lazy attribute loading keeps pure-stdlib imports (`from next_transport import wire`)
working in environments without optional crypto dependencies (`cryptography`),
which only `envelope` requires.
"""

__all__ = ["envelope", "wire", "nonstream"]


def __getattr__(name: str):
    if name in __all__:
        import importlib
        module = importlib.import_module(f".{name}", __name__)
        globals()[name] = module
        return module
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
