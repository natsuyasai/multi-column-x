//! Linux の描画の方式を決める。
//!
//! - 従来の描画: X11（XWayland）で動かし、カラムを独立ウィンドウにする。
//! - ネイティブ描画: Wayland で動かし、カラムをメインウィンドウの中に埋め込む。
//!
//! X11 では WebKitGTK（GTK3）が GPU のバッファを直接合成できず、毎フレーム CPU でコピーする。
//! 逆に X11 のまま埋め込むと独立ウィンドウより遅いため、方式は設定値ではなく、
//! 実際に接続した画面の種類（[`is_native`]）で分岐する。

use std::sync::OnceLock;

/// 設定にかかわらず従来の描画で起動させる環境変数。画面が出ず設定を開けないときの戻し方。
const BACKEND_OVERRIDE_ENV: &str = "MULTI_COLUMN_X_DISPLAY_BACKEND";

/// Wayland に接続できなければ X11 で起動する。
const NATIVE_BACKENDS: &str = "wayland,x11";
const LEGACY_BACKEND: &str = "x11";

static NATIVE: OnceLock<bool> = OnceLock::new();

/// settings.json 文字列から appSettings.globalSettings.linuxNativeWaylandEnabled を読む。
/// 不正 JSON・キー欠落・非 bool は false（既定=無効）。
fn read_native_wayland_enabled(settings_json: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(settings_json)
        .ok()
        .and_then(|root| {
            root.pointer("/appSettings/globalSettings/linuxNativeWaylandEnabled")?
                .as_bool()
        })
        .unwrap_or(false)
}

/// GTK に使わせるバックエンドを決める純粋関数。`None` は GTK の既定に任せる（X11 のセッション）。
fn gdk_backend(
    enabled: bool,
    backend_override: Option<&str>,
    is_wayland_session: bool,
) -> Option<&'static str> {
    if !is_wayland_session {
        return None;
    }
    if enabled && backend_override != Some(LEGACY_BACKEND) {
        Some(NATIVE_BACKENDS)
    } else {
        Some(LEGACY_BACKEND)
    }
}

/// GTK の初期化より前に、使うバックエンドを決める。
/// 再起動した子は環境変数を引き継ぐため、`GDK_BACKEND` は毎回上書きし、
/// 一時的な指定（[`BACKEND_OVERRIDE_ENV`]）は読んだら消す。
pub(crate) fn configure_gdk_backend(settings_json: &str) {
    let backend_override = std::env::var(BACKEND_OVERRIDE_ENV).ok();
    std::env::remove_var(BACKEND_OVERRIDE_ENV);
    let backend = gdk_backend(
        read_native_wayland_enabled(settings_json),
        backend_override.as_deref(),
        std::env::var_os("WAYLAND_DISPLAY").is_some(),
    );
    if let Some(backend) = backend {
        std::env::set_var("GDK_BACKEND", backend);
    }
}

/// 実際に接続した画面の種類を記録する。GTK の初期化後に main スレッドで呼ぶ。
pub(crate) fn detect() {
    use gtk::gdk::prelude::*;
    let native = gtk::gdk::Display::default().is_some_and(|display| display.backend().is_wayland());
    let _ = NATIVE.set(native);
}

/// ネイティブ描画で動いているか。どのスレッドからでも呼べる。
pub(crate) fn is_native() -> bool {
    NATIVE.get().copied().unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(value: serde_json::Value) -> String {
        serde_json::json!({
            "appSettings": { "globalSettings": { "linuxNativeWaylandEnabled": value } }
        })
        .to_string()
    }

    #[test]
    fn 設定と環境変数とセッションの種類から描画の方式が決まる() {
        let on = settings(true.into());
        let off = settings(false.into());
        let not_bool = settings("true".into());
        let missing = r#"{"appSettings":{"globalSettings":{}}}"#.to_string();
        let native = Some("wayland,x11");
        let legacy = Some("x11");
        for (json, backend_override, wayland, expected) in [
            (&off, None, true, legacy),
            (&on, None, true, native),
            (&on, None, false, None),
            (&on, Some("x11"), true, legacy),
            (&missing, None, true, legacy),
            (&not_bool, None, true, legacy),
            (&"{broken".to_string(), None, true, legacy),
            (&String::new(), None, true, legacy),
            (&on, Some(""), true, native),
            (&on, Some("wayland"), true, native),
            (&off, Some("wayland"), true, legacy),
        ] {
            assert_eq!(
                gdk_backend(read_native_wayland_enabled(json), backend_override, wayland),
                expected,
                "json={json} override={backend_override:?} wayland={wayland}"
            );
        }
    }

    #[test]
    fn アプリ内の再起動では前の方式の指定を引き継がない() {
        // プロセスの環境を書き換えるため、他のテストが使わない変数だけを確かめる
        std::env::set_var(BACKEND_OVERRIDE_ENV, "x11");
        let saved = ["GDK_BACKEND", "WAYLAND_DISPLAY"].map(|key| (key, std::env::var_os(key)));
        std::env::set_var("WAYLAND_DISPLAY", "wayland-test");

        configure_gdk_backend(&settings(true.into()));
        let first = std::env::var("GDK_BACKEND");
        let inherited_override = std::env::var_os(BACKEND_OVERRIDE_ENV);
        // 子プロセスはこの時点の環境を引き継いで、同じ処理をもう一度行う
        configure_gdk_backend(&settings(true.into()));
        let second = std::env::var("GDK_BACKEND");

        for (key, value) in saved {
            match value {
                Some(value) => std::env::set_var(key, value),
                None => std::env::remove_var(key),
            }
        }
        assert_eq!(first.as_deref(), Ok("x11"));
        assert_eq!(inherited_override, None);
        assert_eq!(second.as_deref(), Ok("wayland,x11"));
    }
}
