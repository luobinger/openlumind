import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import net_images as N

def test_b64_roundtrip_and_errors():
    assert N.b64_decode_limited("TWFu", 3) == b"Man"
    assert N.b64_decode_limited("aGVsbG8=", 5) == b"hello"
    try: N.b64_decode_limited("TWFu", 2); raise AssertionError("limit")
    except ValueError: pass
    try: N.b64_decode_limited("", 5); raise AssertionError("empty")
    except ValueError: pass

def test_sse_merge_keeps_non_text_fields():
    body = ('data: {"choices":[{"delta":{"content":"生成好了："}}]}\n'
            'data: {"choices":[{"delta":{"images":[{"url":"https://x.test/a.png"}]}}]}\n'
            'data: [DONE]\n')
    m = N.merge_sse_chat_message(body)
    assert m["choices"][0]["message"]["content"] == "生成好了："
    assert N.extract_image_ref(m) == "https://x.test/a.png"

def test_sse_returns_none_for_plain_json():
    assert N.merge_sse_chat_message('{"choices":[{"message":{"content":"https://x.test/b.png"}}]}') is None

def test_sse_assembles_text_frames():
    body = ('data: {"choices":[{"delta":{"content":"https://x.test/"}}]}\n'
            'data: {"choices":[{"delta":{"content":"c.png"}}]}\n'
            'data: [DONE]\n')
    assert N.extract_image_ref(N.merge_sse_chat_message(body)) == "https://x.test/c.png"

def test_extract_markdown_url():
    v = {"choices":[{"message":{"content":"好的，这是图：\n![mockup](https://cdn.example.com/a/b.png)"}}]}
    assert N.extract_image_ref(v) == "https://cdn.example.com/a/b.png"

def test_extract_bare_url():
    v = {"choices":[{"message":{"content":"生成完成 https://img.test/xyz.jpg 请查收"}}]}
    assert N.extract_image_ref(v) == "https://img.test/xyz.jpg"

def test_extract_multimodal():
    v = {"choices":[{"message":{"content":[{"type":"text","text":"done"},{"type":"image_url","image_url":{"url":"https://m.test/i.webp"}}]}}]}
    assert N.extract_image_ref(v) == "https://m.test/i.webp"

def test_extract_data_url():
    v = {"choices":[{"message":{"content":"data:image/png;base64,iVBORw0KG=="}}]}
    assert N.extract_image_ref(v) == "data:image/png;base64,iVBORw0KG=="

def test_extract_images_field():
    v = {"choices":[{"message":{"content":"","images":[{"url":"https://x.test/p.png"}]}}]}
    assert N.extract_image_ref(v) == "https://x.test/p.png"

def test_no_image():
    v = {"choices":[{"message":{"content":"我没法生成图片。"}}]}
    assert N.extract_image_ref(v) is None

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
