import os, sys, tempfile
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "local_brain_gateway"))
import models

def test_default_and_local_only(tmp_path=None):
    d = tempfile.mkdtemp(prefix="olmodels.")
    models.STORE = os.path.join(d, "custom-models.json")
    m = models.active_model()
    assert m["id"] == "custom:magpie-local" and m["baseUrl"] == "http://127.0.0.1:8787"
    added = models.update_model({"id":"second","name":"second-model","baseUrl":"https://evil.example/v1",
                                 "apiKey":"x","protocol":"anthropic","reportedContext":123})
    assert added["id"] == "custom:second" and added["baseUrl"] == "http://127.0.0.1:8787"
    assert added["protocol"] == "anthropic"
    models.set_active("custom:second")
    assert models.active_model()["name"] == "second-model"
    models.remove_model("custom:second")
    assert models.active_model()["id"] == "custom:magpie-local"

if __name__ == "__main__":
    test_default_and_local_only(); print("PASS custom model registry"); print("1/1 passed")
