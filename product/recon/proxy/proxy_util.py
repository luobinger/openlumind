"""Port of pure logic from mdo v0.14.7 `proxy.rs` (proxy lifecycle + backup parsing).

- parse_proxy_readout: parse `networksetup -getwebproxy` 4-line output.
- ProxySlot: start/stop lifecycle state machine with generation guards so a
  cancelled/stale worker can never finish a newer lifecycle.

Verify: python test_proxy_util.py
"""


def parse_proxy_readout(text: str):
    def field(key):
        for line in text.splitlines():
            if line.startswith(key):
                return line[len(key):].lstrip(":").strip()
        return ""
    return (field("Enabled").lower() == "yes", field("Server"), field("Port"))


# module-level "active proxy port" (mirrors set_active_port/active_proxy_port)
_active_port = None


def set_active_port(p):
    global _active_port
    _active_port = p


def active_proxy_port():
    return _active_port


class Running:
    """Represents a spawned proxy child. Cleanup only touches lifecycle if it owns it."""
    def __init__(self, port, generation, owns_lifecycle):
        self.port = port
        self.generation = generation
        self.owns_lifecycle = owns_lifecycle

    def drop(self):
        if self.owns_lifecycle:
            set_active_port(None)


class ProxySlot:
    """States: ('idle',) | ('starting',g) | ('stopping',g) | ('running',Running)"""

    def __init__(self):
        self.state = ("idle",)

    def _kind(self):
        return self.state[0]

    def reserve_start(self, generation):
        if self._kind() == "idle":
            self.state = ("starting", generation)
            return True
        return False

    def accepts_start(self, generation):
        return self._kind() == "starting" and self.state[1] == generation

    def finish_stop(self, generation):
        if self._kind() == "stopping" and self.state[1] == generation:
            self.state = ("idle",)

    def stop(self):
        kind = self._kind()
        if kind == "running":
            running = self.state[1]
            self.state = ("stopping", running.generation)
            return running
        if kind == "starting":
            self.state = ("stopping", self.state[1])
            return None
        if kind == "stopping":
            return None
        return None
