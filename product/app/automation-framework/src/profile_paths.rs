use std::{env, io, path::PathBuf};

/// 主壳可指定数据根目录；独立运行只使用本产品的用户目录。
pub(crate) fn automation_home() -> io::Result<PathBuf> {
    if let Some(path) = env::var_os("OPENLUMIND_AUTOMATION_HOME").filter(|p| !p.is_empty()) {
        return Ok(PathBuf::from(path));
    }

    // 独立运行也必须与旧产品分开；没有用户目录时不往当前目录或共享临时目录落持久数据。
    let home_var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    env::var_os(home_var)
        .filter(|p| !p.is_empty())
        .map(|home| PathBuf::from(home).join(".openlumind").join("automation"))
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, format!("请设置 OPENLUMIND_AUTOMATION_HOME 或 {home_var}")))
}
