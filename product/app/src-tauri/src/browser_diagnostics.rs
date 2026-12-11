use serde_json::{json, Value};
use std::collections::VecDeque;
use std::time::{Duration, Instant};

const METHODS: &[&str] = &["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "OTHER"];
const SEGMENTS: &[&str] = &["api", "v1", "v2", "v3", "users", "items", "list", "search", "status", "health", "assets"];
const TYPES: &[&str] = &["application/json", "text/html", "text/plain", "application/octet-stream", "other"];
const TTL: Duration = Duration::from_secs(600);

#[derive(Default)]
pub(super) struct Diagnostics {
    shapes: VecDeque<(Instant, Value)>,
    click: Option<Value>,
}

fn member(value: &Value, key: &str, allowed: &[&str], fallback: &str) -> String {
    value.get(key).and_then(Value::as_str).filter(|text| allowed.contains(text)).unwrap_or(fallback).into()
}

pub(super) fn location(raw: &str) -> Option<(String, String)> {
    let parsed = url::Url::parse(raw).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") { return None }
    let path = format!("/{}", parsed.path().split('/').filter(|part| !part.is_empty()).take(8)
        .map(|part| if SEGMENTS.contains(&part) { part } else { ":segment" }).collect::<Vec<_>>().join("/"));
    Some((parsed.origin().ascii_serialization(), path))
}

fn shape(value: &Value, origin: &str) -> Option<Value> {
    if value.get("origin").and_then(Value::as_str) != Some(origin) { return None }
    let raw_path = value.get("path")?.as_str()?;
    let path = location(&format!("{origin}{raw_path}"))?.1;
    let status = value.get("status")?.as_u64().filter(|status| *status <= 599)?;
    Some(json!({"origin":origin,"path":path,"method":member(value,"method",METHODS,"OTHER"),
        "status":status,"responseType":member(value,"responseType",TYPES,"other")}))
}

impl Diagnostics {
    pub(super) fn clicked(&mut self, before: Option<String>, after: Option<String>) {
        self.click = Some(json!({"action":"click","changed":match (before,after) {
            (Some(before),Some(after)) => Value::Bool(before != after), _ => Value::Null
        },"observationMs":600,"automaticRetries":0}));
    }

    pub(super) fn snapshot(&mut self, tab: &str, raw_url: &str, raw: &Value, now: Instant) -> Value {
        self.shapes.retain(|(seen, _)| now.saturating_duration_since(*seen) <= TTL);
        let (origin, path) = location(raw_url).unwrap_or_default();
        let mut observed = Vec::new();
        if let Some(entries) = raw.get("network").and_then(Value::as_array) {
            for entry in entries.iter().take(80).filter_map(|entry| shape(entry, &origin)) {
                if let Some(index) = self.shapes.iter().position(|(_, existing)| *existing == entry) { self.shapes.remove(index); }
                self.shapes.push_back((now, entry.clone()));
                while self.shapes.len() > 32 { self.shapes.pop_front(); }
                observed.push(entry);
            }
        }
        let first_error = raw.get("firstError").filter(|error| error.is_object())
            .or_else(|| raw.get("errors").and_then(Value::as_array).and_then(|errors| errors.first())).map(|error| {
            if error["kind"] == "network" {
                return shape(error,&origin).map(|entry| json!({"kind":"network","status":entry["status"],"path":entry["path"]})).unwrap_or(Value::Null);
            }
            json!({
            "kind":member(error,"kind", &["console","script","resource","rejection"],"script"),
            "error":member(error,"error", &["TypeError","SyntaxError","ReferenceError","RangeError","URIError","Error"],"Error")
        })}).or_else(|| observed.iter().find(|entry| entry["status"] == 0 || entry["status"].as_u64().is_some_and(|status| status >= 400))
            .map(|entry| json!({"kind":"network","status":entry["status"],"path":entry["path"]})));
        let shapes = self.shapes.iter().filter(|(_, entry)| entry["origin"] == origin).map(|(_, entry)| entry.clone()).collect::<Vec<_>>();
        json!({"firstError":first_error,"currentTab":{"id":tab,"origin":origin,"path":path,
            "readyState":member(raw,"readyState", &["loading","interactive","complete"],"unknown"),
            "visibility":member(raw,"visibility", &["visible","hidden"],"unknown")},
            "networkFailures":observed.iter().filter(|entry| entry["status"] == 0 || entry["status"].as_u64().is_some_and(|status| status >= 400)).take(8).collect::<Vec<_>>(),
            "interfaceShapes":shapes,"lastAction":self.click.take()})
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostics_redact_values_bound_cache_and_separate_origin_and_session() {
        let now = Instant::now();
        let raw = json!({"errors":[{"kind":"script","error":"TypeError","message":"token=secret"}],
            "network":[{"origin":"https://example.com","path":"/api/users/token-secret?key=secret","method":"POST","status":403,"responseType":"application/json","body":"secret"}],
            "readyState":"complete","visibility":"visible"});
        let mut first = Diagnostics::default();
        first.clicked(Some("opaque-a".into()),Some("opaque-a".into()));
        let output = first.snapshot("tab-a", "https://user:secret@example.com/api/users/secret?token=secret", &raw, now);
        assert_eq!(output["firstError"]["error"], "TypeError");
        assert_eq!(output["currentTab"]["path"], "/api/users/:segment");
        assert_eq!(output["lastAction"]["changed"], false);
        assert!(!output.to_string().contains("secret"));
        assert_eq!(output["interfaceShapes"].as_array().unwrap().len(), 1);
        assert_eq!(first.snapshot("tab-b","https://other.com",&json!({}),now)["interfaceShapes"],json!([]));
        assert_eq!(Diagnostics::default().snapshot("tab-c","https://example.com",&json!({}),now)["interfaceShapes"],json!([]));
        for status in 200..245 {
            let network = json!({"network":[{"origin":"https://example.com","path":"/api/items","method":"GET","status":status}]});
            first.snapshot("tab-a","https://example.com",&network,now);
        }
        assert_eq!(first.shapes.len(),32);
        assert_eq!(first.snapshot("tab-a","https://example.com",&json!({}),now+TTL+Duration::from_secs(1))["interfaceShapes"],json!([]));
    }
}
