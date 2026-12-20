//! Isolated non-Next compatibility boundary for frozen legacy frontend wire contracts.
//!
//! This crate is optional and disabled by default in `lumind-ide`. Next builds never
//! compile or link it, keeping Next native sources, command manifests, and binaries
//! free of legacy identifiers while preserving exact legacy behavior when built with
//! `--features legacy-compat`.

use serde::Deserialize;
use serde_json::Value;

/// Legacy AI configuration fields flattened into `AiConfig` only when `legacy-compat` is enabled.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct AiConfigCompat {
    #[serde(default, rename = "michaelCompression")]
    compression: Option<String>,
}

impl AiConfigCompat {
    /// Returns the legacy compression tier alias if supplied.
    pub fn compression(&self) -> Option<&str> {
        self.compression.as_deref()
    }
}

/// Legacy HTTP response header slots checked after primary OpenLumind headers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LegacyHeader {
    RetryElsewhere,
    CompressionPrefix,
    CompressionCovered,
    Endpoint,
}

/// Maps a neutral header slot to its frozen legacy wire header name.
pub const fn legacy_header_name(slot: LegacyHeader) -> &'static str {
    match slot {
        LegacyHeader::RetryElsewhere => "x-mide-retry-elsewhere",
        LegacyHeader::CompressionPrefix => "x-michael-compression-prefix",
        LegacyHeader::CompressionCovered => "x-michael-compression-covered",
        LegacyHeader::Endpoint => "x-mide-endpoint",
    }
}

/// Legacy portable-archive IPC command variants mapped to `openlumind_pack` / `openlumind_unpack`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LegacyPackCommand {
    Pack,
    Unpack,
}

/// Matches a Tauri invoke command name against the frozen legacy archive command aliases.
pub fn match_pack_command(command: &str) -> Option<LegacyPackCommand> {
    match command {
        "mdo_pack" => Some(LegacyPackCommand::Pack),
        "mdo_unpack" => Some(LegacyPackCommand::Unpack),
        _ => None,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyPackArgs {
    files: Vec<String>,
    out_path: String,
}

#[derive(Deserialize)]
struct LegacyUnpackArgs {
    path: String,
}

/// Parses JSON arguments matching Tauri's `camelCase` contract for the legacy pack command.
pub fn parse_pack_args(payload: &Value) -> Result<(Vec<String>, String), String> {
    let args: LegacyPackArgs =
        serde_json::from_value(payload.clone()).map_err(|e| format!("invalid pack args: {e}"))?;
    Ok((args.files, args.out_path))
}

/// Parses JSON arguments matching Tauri's contract for the legacy unpack command.
pub fn parse_unpack_args(payload: &Value) -> Result<String, String> {
    let args: LegacyUnpackArgs =
        serde_json::from_value(payload.clone()).map_err(|e| format!("invalid unpack args: {e}"))?;
    Ok(args.path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ai_config_compat_deserializes_legacy_compression_field() {
        let compat: AiConfigCompat = serde_json::from_value(json!({
            "michaelCompression": "2m",
        }))
        .unwrap();
        assert_eq!(compat.compression(), Some("2m"));

        let empty: AiConfigCompat = serde_json::from_value(json!({})).unwrap();
        assert_eq!(empty.compression(), None);
    }

    #[test]
    fn legacy_header_slots_are_distinct_and_non_empty() {
        let names = [
            legacy_header_name(LegacyHeader::RetryElsewhere),
            legacy_header_name(LegacyHeader::CompressionPrefix),
            legacy_header_name(LegacyHeader::CompressionCovered),
            legacy_header_name(LegacyHeader::Endpoint),
        ];
        assert!(names.iter().all(|n| n.starts_with("x-") && !n.is_empty()));
        assert_eq!(names.iter().collect::<std::collections::HashSet<_>>().len(), 4);
    }

    #[test]
    fn legacy_pack_commands_and_args_roundtrip() {
        assert_eq!(match_pack_command("mdo_pack"), Some(LegacyPackCommand::Pack));
        assert_eq!(
            match_pack_command("mdo_unpack"),
            Some(LegacyPackCommand::Unpack)
        );
        assert_eq!(match_pack_command("openlumind_pack"), None);
        assert_eq!(match_pack_command("unknown"), None);

        let (files, out_path) = parse_pack_args(&json!({
            "files": ["a.txt", "b.txt"],
            "outPath": "out.olpack",
        }))
        .unwrap();
        assert_eq!(files, vec!["a.txt", "b.txt"]);
        assert_eq!(out_path, "out.olpack");

        assert!(parse_pack_args(&json!({ "files": ["a.txt"] })).is_err());

        let path = parse_unpack_args(&json!({ "path": "out.olpack" })).unwrap();
        assert_eq!(path, "out.olpack");
        assert!(parse_unpack_args(&json!({})).is_err());
    }
}
