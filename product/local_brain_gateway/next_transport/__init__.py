"""Standalone transport envelope and wire-protocol modules for OpenLumind Next.

Contract source of truth:
- Desktop host `mse.rs` (AES-256-GCM framing & AAD construction)
- Desktop host `protocol.rs` (OpenAI / Anthropic / xAI Responses translation)
"""

from . import envelope, wire, nonstream

__all__ = ["envelope", "wire", "nonstream"]
