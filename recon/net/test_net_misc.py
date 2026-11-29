import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import net_misc as M

def test_image_size_snaps():
    assert M.image_size_for_model("gpt-image-2", 2048, 2048) == "1024x1024"
    assert M.image_size_for_model("gpt-image-2", 1920, 1080) == "1536x1024"
    assert M.image_size_for_model("dall-e-3", 800, 1200) == "1024x1536"

def test_image_size_passthrough_and_auto():
    assert M.image_size_for_model("flux-pro", 1920, 1080) == "1920x1080"
    assert M.image_size_for_model("gpt-image-2", None, None) == "auto"

def test_null_and_empty_error_not_error():
    assert M.upstream_error_message({"error": None, "data": [{"b64_json": "AAA"}]}) is None
    assert M.upstream_error_message({"error": {}, "data": []}) is None
    assert M.upstream_error_message({"error": {"message": "   "}}) is None
    assert M.upstream_error_message({"data": []}) is None

def test_real_errors_recognized():
    assert M.upstream_error_message({"error": {"message": "bad model"}}) == "bad model"
    assert M.upstream_error_message({"error": "quota exceeded"}) == "quota exceeded"
    assert M.upstream_error_message({"error": {"code": 42}}) is not None

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
