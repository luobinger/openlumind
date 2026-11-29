import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import db_urls as U

def test_percent_decode():
    assert U.percent_decode("a%20b+c") == "a b c"
    assert U.percent_decode("中%2F文") == "中/文"
    assert U.percent_decode("plain") == "plain"

def test_elastic_tls():
    assert U.elastic_base_and_tls("https://user:pw@es.example.com:9200") == ("https://user:pw@es.example.com:9200", False)
    assert U.elastic_base_and_tls("https://es.internal:9200?insecure_tls=true") == ("https://es.internal:9200", True)
    assert U.elastic_base_and_tls("https://es.internal:9200/?sslmode=no-verify") == ("https://es.internal:9200", True)
    base, insecure = U.elastic_base_and_tls("https://es:9200?insecure_tls=false&x=1")
    assert insecure is False and "x=1" in base
    assert U.elastic_base_and_tls("not a url") == ("not a url", False)

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
