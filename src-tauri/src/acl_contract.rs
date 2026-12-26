// src-tauri/src/acl_contract.rs
//
// アプリ独自 IPC コマンドの ACL（capability）契約テスト。
// build.rs で AppManifest::commands に列挙したコマンド一覧と、
// src-tauri/capabilities/*.json の許可設定が、
// lib.rs の generate_handler! に登録された全コマンドと矛盾していないかを検証する。

#[cfg(test)]
pub(crate) use tests::capability_files;

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    /// capabilities フォルダの全ファイル（名前, 内容）。ファイルを足しても検査から漏れないよう、列挙せず走査する。
    pub(crate) fn capability_files() -> Vec<(String, serde_json::Value)> {
        let directory = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut files: Vec<(String, serde_json::Value)> = std::fs::read_dir(directory)
            .expect("capabilities を読める")
            .map(|entry| {
                let path = entry.expect("capabilities の項目を読める").path();
                let name = path
                    .file_name()
                    .expect("ファイル名がある")
                    .to_string_lossy()
                    .into_owned();
                let content = std::fs::read_to_string(&path).expect("capability を読める");
                let json = serde_json::from_str(&content)
                    .unwrap_or_else(|e| panic!("{name} は JSON で定義する: {e}"));
                (name, json)
            })
            .collect();
        files.sort_by(|a, b| a.0.cmp(&b.0));
        for expected in ["column-webview.json", "default.json", "updater.json"] {
            assert!(
                files.iter().any(|(name, _)| name == expected),
                "{expected} が見つからない"
            );
        }
        files
    }

    /// lib.rs の `tauri::generate_handler![ ... ]` に登録されているコマンド関数名を抽出する。
    /// `commands::xxx::yyy,` 形式の各行から、最後の `::` 以降（関数名）だけを取り出す。
    /// `#[cfg(...)]` 等の属性行やコメント行は無視する。
    fn commands_registered_in_generate_handler() -> Vec<String> {
        let lib_src = include_str!("lib.rs");
        let marker = "tauri::generate_handler![";
        let start = lib_src
            .find(marker)
            .expect("generate_handler! が lib.rs に見つからない")
            + marker.len();
        let end = lib_src[start..]
            .find("])")
            .expect("generate_handler! の閉じ括弧が見つからない")
            + start;
        let body = &lib_src[start..end];

        body.lines()
            .filter_map(|line| {
                let line = line.trim();
                if line.is_empty() || line.starts_with("//") || line.starts_with('#') {
                    return None;
                }
                let line = line.trim_end_matches(',');
                line.rsplit("::").next().map(|s| s.trim().to_string())
            })
            .filter(|s| !s.is_empty())
            .collect()
    }

    /// build.rs の `AppManifest::new().commands(&[ ... ])` に列挙された文字列リテラルを抽出する。
    fn commands_declared_in_build_rs() -> Vec<String> {
        let build_src = include_str!("../build.rs");
        let marker = ".commands(&[";
        let start = build_src
            .find(marker)
            .expect(".commands(&[ が build.rs に見つからない")
            + marker.len();
        let end = build_src[start..]
            .find("])")
            .expect("commands(&[...]) の閉じ括弧が build.rs に見つからない")
            + start;

        // コメント行はコンマ区切りの前に取り除く（コメント行と次のリテラルが同じ
        // カンマ区切り片に混ざり、リテラルごと除外されてしまうのを防ぐため）。
        let body_without_comment_lines: String = build_src[start..end]
            .lines()
            .filter(|line| !line.trim().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");

        body_without_comment_lines
            .split(',')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.trim_matches('"').to_string())
            .filter(|s| !s.is_empty())
            .collect()
    }

    /// 権限の識別子（文字列形式とオブジェクト形式の両方）。
    fn permission_identifiers(capability: &serde_json::Value) -> Vec<&str> {
        capability["permissions"]
            .as_array()
            .expect("permissions 配列が見つからない")
            .iter()
            .map(|p| {
                p.as_str()
                    .or_else(|| p["identifier"].as_str())
                    .expect("権限の識別子は文字列")
            })
            .collect()
    }

    /// capabilities/*.json の `permissions` 配列に含まれる、
    /// アプリ独自コマンドの許可（`allow-xxxx-yyyy` 形式で `:` を含まないもの）を集める。
    /// core:* / shell:* / store:* 等のプラグイン権限（`:` を含む識別子）は対象外。
    fn app_command_permissions_in_all_capabilities() -> BTreeSet<String> {
        let mut result = BTreeSet::new();
        for (_, json) in capability_files() {
            for permission in permission_identifiers(&json) {
                if permission.starts_with("allow-") && !permission.contains(':') {
                    result.insert(permission.to_string());
                }
            }
        }
        result
    }

    /// column-webview.json の `permissions` 配列に含まれるアプリ独自コマンドの許可だけを集める。
    fn app_command_permissions_in_column_webview() -> BTreeSet<String> {
        let json: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/column-webview.json"))
                .expect("column-webview.json のパースに失敗した");
        json["permissions"]
            .as_array()
            .expect("permissions 配列が見つからない")
            .iter()
            .filter_map(|v| v.as_str())
            .filter(|s| s.starts_with("allow-") && !s.contains(':'))
            .map(|s| s.to_string())
            .collect()
    }

    /// コマンド名（snake_case）を Tauri の自動生成権限 ID（`allow-<kebab-case>`）に変換する。
    fn to_allow_permission(command: &str) -> String {
        format!("allow-{}", command.replace('_', "-"))
    }

    #[test]
    fn libに登録された全コマンドがビルドスクリプトのapp_manifestに列挙されている() {
        let registered = commands_registered_in_generate_handler();
        assert!(
            !registered.is_empty(),
            "generate_handler! からコマンドを抽出できなかった"
        );
        let declared: BTreeSet<String> = commands_declared_in_build_rs().into_iter().collect();

        let missing: Vec<&String> = registered
            .iter()
            .filter(|cmd| !declared.contains(*cmd))
            .collect();
        assert!(
            missing.is_empty(),
            "build.rs の app_manifest に列挙されていないコマンドがある: {missing:?}"
        );
    }

    #[test]
    fn libに登録された全コマンドがいずれかのcapabilityで許可されている() {
        let registered: BTreeSet<String> = commands_registered_in_generate_handler()
            .into_iter()
            .collect();
        let expected_permissions: BTreeSet<String> = registered
            .iter()
            .map(|cmd| to_allow_permission(cmd))
            .collect();
        let actual_permissions = app_command_permissions_in_all_capabilities();

        let missing: Vec<&String> = expected_permissions
            .difference(&actual_permissions)
            .collect();
        assert!(
            missing.is_empty(),
            "どの capability でも許可されていないコマンド権限がある: {missing:?}"
        );

        // 登録されていないコマンドの権限が capability に残っていないか（削除漏れ検知）。
        let stale: Vec<&String> = actual_permissions
            .difference(&expected_permissions)
            .collect();
        assert!(
            stale.is_empty(),
            "generate_handler! に存在しないコマンドの許可が capability に残っている（削除漏れ）: {stale:?}"
        );
    }

    #[test]
    fn x上のページ向けcapabilityにはinjectが使うコマンドだけが許可されている() {
        // src-tauri/src/inject/_src/ 配下で invoke() されているコマンドのみを列挙する。
        // （context_menu.ts / image_popup.ts / popup_toolbar.ts / video_long_press_menu.ts /
        //   scroll_event.ts / auto_reload.ts / keyboard_shortcut.ts / api_rate_limit_monitor.ts /
        //   media_preview_desktop.ts / compose_window.ts を grep して確認済み）
        let expected_commands = [
            "open_popup_window",
            "open_link_popup_window",
            "close_popup_window",
            "get_compose_keep_open",
            "set_compose_keep_open",
            "switch_popup_session",
            "report_webview_scroll",
            "report_new_posts_count",
            "report_official_settings",
            "report_api_rate_limit",
            "report_timeline_response",
            "report_keyboard_shortcut",
            "download_video",
            "show_media_preview",
            "close_media_preview",
            "keep_media_preview",
        ];
        let expected_permissions: BTreeSet<String> = expected_commands
            .iter()
            .map(|cmd| to_allow_permission(cmd))
            .collect();

        let actual_permissions = app_command_permissions_in_column_webview();

        assert_eq!(
            expected_permissions, actual_permissions,
            "column-webview.json のアプリコマンド許可が inject の利用コマンドと一致しない"
        );
    }

    /// capability の `windows` / `webviews` の指定（`*` と `?` を使える）がラベルに一致するか。
    fn matches_label_pattern(pattern: &str, label: &str) -> bool {
        let mut chars = pattern.chars();
        match chars.next() {
            None => label.is_empty(),
            Some('*') => label
                .char_indices()
                .map(|(i, _)| i)
                .chain(std::iter::once(label.len()))
                .any(|i| matches_label_pattern(chars.as_str(), &label[i..])),
            Some(expected) => {
                let mut label_chars = label.chars();
                label_chars
                    .next()
                    .is_some_and(|actual| expected == '?' || actual == expected)
                    && matches_label_pattern(chars.as_str(), label_chars.as_str())
            }
        }
    }

    #[test]
    fn ラベルの指定はワイルドカードを含めて照合できる() {
        for (pattern, label) in [
            ("media-preview", "media-preview"),
            ("*", "media-preview"),
            ("media-*", "media-preview"),
            ("*-preview", "media-preview"),
            ("media?preview", "media-preview"),
            ("column-*", "column-"),
        ] {
            assert!(matches_label_pattern(pattern, label), "{pattern} {label}");
        }
        for (pattern, label) in [
            ("main", "media-preview"),
            ("popup-*", "media-preview"),
            ("media", "media-preview"),
            ("media-preview-*", "media-preview"),
        ] {
            assert!(!matches_label_pattern(pattern, label), "{pattern} {label}");
        }
    }

    /// 独自プロトコルのページは Tauri の判定上ローカルなので、ラベルが一致すると IPC 権限が付く。
    #[test]
    fn 拡大表示ウィンドウのラベルはどのcapabilityの対象にも一致しない() {
        let mut checked = 0;
        for (name, json) in capability_files() {
            for key in ["windows", "webviews"] {
                for pattern in json[key].as_array().into_iter().flatten() {
                    let pattern = pattern.as_str().expect("ラベルの指定は文字列");
                    assert!(
                        !pattern.contains(['[', '{']),
                        "照合できない指定がある: {pattern}"
                    );
                    assert!(
                        !matches_label_pattern(
                            pattern,
                            crate::ipc_constants::labels::MEDIA_PREVIEW
                        ),
                        "{name} の {key} の指定 {pattern} が拡大表示ウィンドウに一致する"
                    );
                    checked += 1;
                }
            }
        }
        assert!(checked > 0, "ラベルの指定が 1 件も見つからない");
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json は JSON");
        assert!(
            config["app"]["security"].get("capabilities").is_none(),
            "tauri.conf.json に capability を直接定義した場合はこのテストの対象に加える"
        );
    }

    #[test]
    fn x以外のサイト向けのremote設定を持つcapabilityが存在しない() {
        let allowed_prefixes = [
            "https://x.com/",
            "https://*.x.com/",
            "https://twitter.com/",
            "https://*.twitter.com/",
        ];

        for (name, json) in capability_files() {
            if let Some(urls) = json["remote"]["urls"].as_array() {
                for url in urls {
                    let url = url.as_str().unwrap();
                    assert!(
                        allowed_prefixes
                            .iter()
                            .any(|prefix| url.starts_with(prefix)),
                        "{name} に x.com / twitter.com 以外の remote url がある: {url}"
                    );
                }
            }
        }
    }

    /// 購読は、宛先を絞ったイベント（他アカウントの通知、`tauri://drag-drop` のファイルパスなど）も受け取れ、
    /// `tauri://close-requested` ではメインウィンドウを閉じられなくする。購読解除は他の WebView の購読も消せる。
    /// ページへの通知は `notify_page`（Rust からの eval）で行う。
    #[test]
    fn リモートのページ向けcapabilityはイベントの権限を持たない() {
        let mut checked = 0;
        for (name, json) in capability_files() {
            if json.get("remote").is_none() {
                continue;
            }
            for permission in permission_identifiers(&json) {
                // `core:default` は `core:event:default` を含む
                assert!(
                    !permission.starts_with("core:event:") && permission != "core:default",
                    "{name} にイベントの権限がある: {permission}"
                );
            }
            checked += 1;
        }
        assert!(checked > 0, "リモート向けの capability が見つからない");
    }

    #[test]
    fn column_webviewはopenerとshellの権限を持たない() {
        let json: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/column-webview.json"))
                .expect("column-webview.json のパースに失敗した");
        let permissions: Vec<&str> = json["permissions"]
            .as_array()
            .expect("permissions 配列が見つからない")
            .iter()
            .filter_map(|p| p.as_str().or_else(|| p["identifier"].as_str()))
            .collect();
        for permission in permissions {
            assert!(
                !permission.starts_with("opener:") && !permission.starts_with("shell:"),
                "リモートの x.com ページに付く capability に {permission} を含めてはならない"
            );
        }
    }

    /// デスクトップのカラムは main ウィンドウの子 WebView（`currentWindow.label` が "main"、
    /// `currentWebview.label` が "column-…"）。capability の `windows` はウィンドウのラベルで判定
    /// されるため、"main" が無いと全カラムの inject IPC が ACL で拒否される（実機で確認済み）。
    #[test]
    fn column_webviewのwindowsにmainが含まれる_デスクトップのカラムはmainの子webviewのため() {
        let json: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/column-webview.json"))
                .expect("column-webview.json のパースに失敗した");
        let windows: Vec<&str> = json["windows"]
            .as_array()
            .expect("windows 配列が見つからない")
            .iter()
            .filter_map(|w| w.as_str())
            .collect();
        assert!(
            windows.contains(&"main"),
            "column-webview.json の windows に main が無いと、デスクトップのカラムの IPC が拒否される"
        );
    }

    #[test]
    fn いずれのcapabilityもshellプラグインの権限を持たない() {
        for (name, json) in capability_files() {
            for permission in permission_identifiers(&json) {
                assert!(
                    !permission.starts_with("shell:"),
                    "{name} に shell プラグインの権限がある: {permission}"
                );
            }
        }
    }

    #[test]
    fn 開くことを許可する外部ページはリリース一覧と利用ガイドのページだけである() {
        let json: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json"))
                .expect("default.json のパースに失敗した");
        let permissions = json["permissions"]
            .as_array()
            .expect("permissions 配列が見つからない");

        // `opener:` で始まる識別子（文字列形式・オブジェクト形式の両方）を集める。
        let opener_identifiers: Vec<&str> = permissions
            .iter()
            .filter_map(|p| p.as_str().or_else(|| p["identifier"].as_str()))
            .filter(|id| id.starts_with("opener:"))
            .collect();
        assert_eq!(
            opener_identifiers,
            vec!["opener:allow-open-url"],
            "default.json の opener 許可は opener:allow-open-url のみでなければならない"
        );

        let scoped = permissions
            .iter()
            .find(|p| p["identifier"].as_str() == Some("opener:allow-open-url"))
            .expect("opener:allow-open-url はスコープ付き（オブジェクト形式）で指定する");
        let allow = scoped["allow"]
            .as_array()
            .expect("opener:allow-open-url に allow 配列が無い");
        let expected = [
            "https://github.com/natsuyasai/multi-column-x/releases",
            "https://natsuyasai.github.io/multi-column-x/auto-reload-timing",
            "https://natsuyasai.github.io/multi-column-x/en/auto-reload-timing",
            "https://natsuyasai.github.io/multi-column-x/",
            "https://natsuyasai.github.io/multi-column-x/en/",
        ];
        assert_eq!(
            allow.len(),
            expected.len(),
            "許可 URL は 5 件だけでなければならない"
        );
        for (entry, url) in allow.iter().zip(expected) {
            assert_eq!(
                *entry,
                serde_json::json!({ "url": url }),
                "許可 URL はリリース一覧・図解ページ・利用ガイドのトップページ（日本語版・英語版）の完全一致のみでなければならない"
            );
            assert!(
                !url.contains(['*', '?', '[', '{']),
                "許可 URL にワイルドカードを含めない: {url}"
            );
        }
        assert!(
            scoped.get("deny").is_none(),
            "スコープに deny が混ざっていない（単純な許可のみ）"
        );
    }

    #[test]
    fn メインウィンドウ向けcapabilityはremoteを持たずlocalのみに適用される() {
        for (name, json) in capability_files() {
            if name == "column-webview.json" {
                continue;
            }
            assert!(
                json.get("remote").is_none(),
                "{name} は local のみに適用されるべきだが remote 設定を持っている"
            );
        }
    }
}
