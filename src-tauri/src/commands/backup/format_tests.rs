//! バックアップ形式（`format.rs`）の単体テスト。
//! `backup/mod.rs` に `#[cfg(test)] mod format_tests;` として配線する。
use serde_json::{json, Value};

use super::format::{
    build_export, encode_export, io_coded, migrate_to_current, parse_backup, BackupError,
    BACKUP_FORMAT, EXCLUDED_GLOBAL_SETTINGS_KEYS, MAX_COLUMNS, MAX_FILE_BYTES, SCHEMA_VERSION,
};
use crate::commands::settings::{
    AppSettingsData, AutoReloadTiming, ColumnPresetData, GlobalSettingsData, MediaPreviewMaxSize,
    PopupWindowBoundsMode,
};

const FORBIDDEN_KEYS: [&str; 8] = [
    "dataDirectory",
    "createdAt",
    "windowBounds",
    "pendingDataDirectoryDeletions",
    "hardwareVideoDecodeEnabled",
    "h264DownloadPromptDismissed",
    "linuxNativeWaylandEnabled",
    "columnSuspendEnabled",
];

fn column_json(id: &str, account_id: &str) -> Value {
    json!({ "id": id, "accountId": account_id })
}

fn envelope(columns: Vec<Value>) -> Value {
    json!({
        "format": BACKUP_FORMAT,
        "schemaVersion": SCHEMA_VERSION,
        "appVersion": "1.0.0",
        "exportedAt": "2026-01-01T00:00:00Z",
        "accounts": [
            { "backupAccountId": "A", "label": "アカウントA", "color": "#1d9bf0" }
        ],
        "columns": columns,
        "globalSettings": {}
    })
}

fn parse_value(value: &Value) -> Result<Value, BackupError> {
    let bytes = serde_json::to_vec(value).unwrap();
    parse_backup(&bytes).map(|file| serde_json::to_value(&file).unwrap())
}

fn collect_keys(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (k, v) in map {
                out.push(k.clone());
                collect_keys(v, out);
            }
        }
        Value::Array(items) => items.iter().for_each(|v| collect_keys(v, out)),
        _ => {}
    }
}

fn sample_settings() -> AppSettingsData {
    serde_json::from_value(json!({
        "accounts": [
            {
                "id": "acc-1", "label": "メイン", "dataDirectory": "/secret/acc-1",
                "color": "#1d9bf0", "createdAt": "2026-01-01T00:00:00Z", "xUserId": "111"
            },
            {
                "id": "acc-2", "label": "サブ", "dataDirectory": "/secret/acc-2",
                "color": "#e0245e", "createdAt": "2026-01-02T00:00:00Z"
            }
        ],
        "columns": [
            {
                "id": "col-1", "accountId": "acc-1", "pageType": "home",
                "width": 350.0, "order": 0, "settings": {}
            },
            {
                "id": "col-2", "accountId": "acc-2", "pageType": "notifications",
                "width": 350.0, "order": 1, "settings": {}
            }
        ],
        "globalSettings": {
            "theme": "dark",
            "windowBounds": { "x": 10.0, "y": 20.0, "width": 800.0, "height": 600.0 },
            "pendingDataDirectoryDeletions": ["/secret/old"],
            "hardwareVideoDecodeEnabled": false,
            "h264DownloadPromptDismissed": true,
            "presets": [
                {
                    "id": "p1", "name": "プリセット",
                    "columns": [{
                        "id": "pc-1", "accountId": "acc-1", "pageType": "home",
                        "width": 350.0, "order": 0, "settings": {}
                    }]
                }
            ]
        }
    }))
    .unwrap()
}

#[test]
fn 未知フィールドと欠落フィールドを含む_bom_付きファイルを読み込める() {
    let mut value = envelope(vec![column_json("c1", "A")]);
    value["unknownKey"] = json!("無視される");
    value["columns"][0]["unknownColumnKey"] = json!(1);
    let mut bytes = vec![0xEF, 0xBB, 0xBF];
    bytes.extend(serde_json::to_vec(&value).unwrap());

    let parsed = parse_backup(&bytes).expect("検証に成功する");
    let out = serde_json::to_value(&parsed).unwrap();

    assert!(out["accounts"][0]["xUserId"].is_null());
    assert_eq!(out["columns"][0]["pageType"], "home");
    let mut keys = vec![];
    collect_keys(&out, &mut keys);
    assert!(!keys.contains(&"unknownKey".to_string()));
    assert!(!keys.contains(&"unknownColumnKey".to_string()));
}

#[test]
fn 列数を含まない旧バックアップを読み込むと列数は2になる() {
    let mut value = envelope(vec![column_json("c1", "A")]);
    value["globalSettings"] = json!({ "mobileTwoColumnEnabled": true });

    let parsed = parse_value(&value).expect("検証に成功する");

    assert_eq!(parsed["globalSettings"]["mobileColumnCount"], 2);
}

#[test]
fn 壊れたjsonは破損として拒否される() {
    let result = parse_backup(b"{ not json");

    assert!(matches!(result, Err(BackupError::BrokenJson { .. })));
}

#[test]
fn 形式識別子が違うファイルは拒否される() {
    let mut value = envelope(vec![]);
    value["format"] = json!("other-app-backup");

    assert!(matches!(
        parse_value(&value),
        Err(BackupError::FormatMismatch { .. })
    ));
}

#[test]
fn 現行より新しいスキーマバージョンは将来バージョンとして拒否される() {
    let mut value = envelope(vec![]);
    value["schemaVersion"] = json!(SCHEMA_VERSION + 1);

    match parse_value(&value) {
        Err(BackupError::FutureVersion { found, current }) => {
            assert_eq!(found, u64::from(SCHEMA_VERSION) + 1);
            assert_eq!(current, u64::from(SCHEMA_VERSION));
        }
        other => panic!("FutureVersion を期待: {other:?}"),
    }
}

#[test]
fn 数値として不正なスキーマバージョンは将来バージョンではなく拒否される() {
    for raw in ["0", "\"1\"", "1.5", "-1", "null", "18446744073709551616"] {
        let text = format!(
            "{{\"format\":\"{BACKUP_FORMAT}\",\"schemaVersion\":{raw},\"accounts\":[],\"columns\":[]}}"
        );

        let result = parse_backup(text.as_bytes());

        assert!(
            result.is_err() && !matches!(result, Err(BackupError::FutureVersion { .. })),
            "schemaVersion={raw} は形式エラーで拒否される: {result:?}"
        );
    }
}

#[test]
fn サイズ上限をちょうど超えたファイルは中身を見ずに拒否される() {
    let bytes = vec![b' '; MAX_FILE_BYTES + 1];

    assert!(matches!(
        parse_backup(&bytes),
        Err(BackupError::TooLarge { .. })
    ));
}

#[test]
fn サイズ上限ちょうどのファイルは大きさを理由に拒否されない() {
    let mut bytes = serde_json::to_vec(&envelope(vec![])).unwrap();
    bytes.resize(MAX_FILE_BYTES, b' ');

    assert!(parse_backup(&bytes).is_ok());
}

#[test]
fn カラム数が上限を1件超えると拒否される() {
    let columns = (0..=MAX_COLUMNS)
        .map(|i| column_json(&format!("c{i}"), "A"))
        .collect();

    assert!(matches!(
        parse_value(&envelope(columns)),
        Err(BackupError::LimitExceeded { .. })
    ));
}

#[test]
fn カラム数が上限ちょうどなら受理される() {
    let columns = (0..MAX_COLUMNS)
        .map(|i| column_json(&format!("c{i}"), "A"))
        .collect();

    assert!(parse_value(&envelope(columns)).is_ok());
}

#[test]
fn 文字列長の上限を超えるラベルは拒否される() {
    let mut value = envelope(vec![]);
    value["accounts"][0]["label"] = json!("あ".repeat(101));

    assert!(matches!(
        parse_value(&value),
        Err(BackupError::LimitExceeded { .. })
    ));
}

#[test]
fn 外部カラムのhttpsのurlは受理される() {
    let mut column = column_json("e1", "e1");
    column["pageType"] = json!("external");
    column["customUrl"] = json!("https://example.com/");

    assert!(parse_value(&envelope(vec![column])).is_ok());
}

#[test]
fn 外部カラムとカスタムカラムのhttp_https以外のurlは拒否される() {
    for page_type in ["external", "custom"] {
        for url in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,x",
            "ftp://example.com/",
            "not a url",
        ] {
            let mut column = column_json("e1", "e1");
            column["pageType"] = json!(page_type);
            column["customUrl"] = json!(url);

            let result = parse_value(&envelope(vec![column]));

            match &result {
                Err(BackupError::InvalidField { field, reason }) => {
                    assert_eq!(field, "columns.customUrl");
                    assert_eq!(reason, "urlSchemeUnsupported");
                }
                other => panic!("{page_type} の {url} は拒否される: {other:?}"),
            }
        }
    }
}

#[test]
fn ファイルに含まれる端末依存項目は取り込まれない() {
    let mut value = envelope(vec![column_json("c1", "A")]);
    value["accounts"][0]["dataDirectory"] = json!("/etc");
    value["accounts"][0]["createdAt"] = json!("2020-01-01T00:00:00Z");
    value["globalSettings"] = json!({
        "theme": "dark",
        "windowBounds": { "x": 1.0, "y": 1.0, "width": 1.0, "height": 1.0 },
        "pendingDataDirectoryDeletions": ["/etc"],
        "hardwareVideoDecodeEnabled": false,
        "h264DownloadPromptDismissed": true
    });

    let out = parse_value(&value).expect("受理される");

    let mut keys = vec![];
    collect_keys(&out, &mut keys);
    for forbidden in FORBIDDEN_KEYS {
        assert!(
            !keys.contains(&forbidden.to_string()),
            "{forbidden} が結果に残っている"
        );
    }
    assert_eq!(out["globalSettings"]["theme"], "dark");
}

#[test]
fn スキーマバージョン1の移行は内容を変えない() {
    let value = envelope(vec![column_json("c1", "A")]);

    let migrated = migrate_to_current(value.clone(), 1).expect("移行できる");

    assert_eq!(migrated, value);
}

#[test]
fn エクスポートの全体構造にエンベロープとスキーマバージョンが入る() {
    let file = build_export(&sample_settings(), "1.2.3", "2026-05-06T07:08:09Z");
    let out = serde_json::to_value(&file).unwrap();

    assert_eq!(out["format"], BACKUP_FORMAT);
    assert_eq!(out["schemaVersion"], SCHEMA_VERSION);
    assert_eq!(out["appVersion"], "1.2.3");
    assert_eq!(out["exportedAt"], "2026-05-06T07:08:09Z");
    assert_eq!(out["columns"].as_array().unwrap().len(), 2);
    assert_eq!(
        out["globalSettings"]["presets"].as_array().unwrap().len(),
        1
    );
}

#[test]
fn エクスポートのアカウントはバックアップ用id_ラベル_色_xユーザーidだけを持つ() {
    let file = build_export(&sample_settings(), "1.0.0", "2026-01-01T00:00:00Z");
    let out = serde_json::to_value(&file).unwrap();

    let mut first: Vec<String> = out["accounts"][0]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    first.sort();
    assert_eq!(first, vec!["backupAccountId", "color", "label", "xUserId"]);
    assert_eq!(out["accounts"][0]["xUserId"], "111");

    let second = out["accounts"][1].as_object().unwrap();
    assert!(second
        .keys()
        .all(|k| ["backupAccountId", "color", "label", "xUserId"].contains(&k.as_str())));
}

#[test]
fn エクスポートに端末依存項目とパスが含まれない() {
    let file = build_export(&sample_settings(), "1.0.0", "2026-01-01T00:00:00Z");
    let text = serde_json::to_string(&file).unwrap();
    let out: Value = serde_json::from_str(&text).unwrap();

    let mut keys = vec![];
    collect_keys(&out, &mut keys);
    for forbidden in FORBIDDEN_KEYS {
        assert!(
            !keys.contains(&forbidden.to_string()),
            "{forbidden} が出力に含まれる"
        );
    }
    assert!(!text.contains("/secret/"));
    assert!(!text.to_lowercase().contains("cookie"));
}

#[test]
fn ネイティブ描画の設定はバックアップに書き出されない() {
    let mut settings = sample_settings();
    settings.global_settings.linux_native_wayland_enabled = true;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();

    let global = out["globalSettings"].as_object().unwrap();
    assert!(!global.contains_key("linuxNativeWaylandEnabled"));
}

#[test]
fn 追加した2つの設定はバックアップに含まれない() {
    let settings = sample_settings();
    assert!(!settings.global_settings.hardware_video_decode_enabled);
    assert!(settings.global_settings.h264_download_prompt_dismissed);

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();

    let global = out["globalSettings"].as_object().unwrap();
    assert!(!global.contains_key("hardwareVideoDecodeEnabled"));
    assert!(!global.contains_key("h264DownloadPromptDismissed"));
}

#[test]
fn 休止の設定はバックアップに含まれない() {
    let mut settings = sample_settings();
    settings.global_settings.column_suspend_enabled = true;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();

    let global = out["globalSettings"].as_object().unwrap();
    assert!(!global.contains_key("columnSuspendEnabled"));
}

#[test]
fn アプリuiの表示サイズはバックアップに含まれない() {
    let mut settings = sample_settings();
    settings.global_settings.ui_scale = "xLarge".to_string();

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();

    let global = out["globalSettings"].as_object().unwrap();
    assert!(!global.contains_key("uiScale"));
}

#[test]
fn エクスポートのglobalsettingsキーは既定値のキー集合から除外リストを引いたものと一致する() {
    let default_keys: std::collections::BTreeSet<String> =
        serde_json::to_value(GlobalSettingsData::default())
            .unwrap()
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect();
    let excluded: std::collections::BTreeSet<String> = EXCLUDED_GLOBAL_SETTINGS_KEYS
        .iter()
        .map(|k| k.to_string())
        .collect();

    let file = build_export(&sample_settings(), "1.0.0", "2026-01-01T00:00:00Z");
    let exported_keys: std::collections::BTreeSet<String> = serde_json::to_value(&file).unwrap()
        ["globalSettings"]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();

    assert!(excluded.is_subset(&default_keys));
    assert!(exported_keys.is_disjoint(&excluded));
    let union: std::collections::BTreeSet<String> =
        exported_keys.union(&excluded).cloned().collect();
    assert_eq!(union, default_keys);
}

#[test]
fn バックアップに言語設定が含まれる() {
    let mut settings = sample_settings();
    settings.global_settings.language = "en".to_string();

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();

    assert_eq!(out["globalSettings"]["language"], "en");
}

#[test]
fn grokボタンを非表示にする設定はバックアップに含まれ復元すると設定が戻る() {
    let mut settings = sample_settings();
    settings.global_settings.hide_grok_button_enabled = true;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();
    assert_eq!(out["globalSettings"]["hideGrokButtonEnabled"], json!(true));

    let bytes = serde_json::to_vec(&file).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");
    let restored = parsed
        .global_settings
        .apply_onto(&GlobalSettingsData::default());
    assert!(restored.hide_grok_button_enabled);
}

#[test]
fn 拡大表示の設定はバックアップから復元される() {
    let mut settings = sample_settings();
    settings.global_settings.media_preview_enabled = true;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();
    assert_eq!(out["globalSettings"]["mediaPreviewEnabled"], json!(true));

    let bytes = serde_json::to_vec(&file).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");
    let current = GlobalSettingsData {
        media_preview_enabled: false,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);
    assert!(restored.media_preview_enabled);
}

#[test]
fn 拡大表示の値がない古いバックアップを復元するとoffになる() {
    let mut v = envelope(vec![]);
    v["globalSettings"] = json!({ "theme": "dark" });
    let bytes = serde_json::to_vec(&v).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");

    let current = GlobalSettingsData {
        media_preview_enabled: true,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);

    assert!(!restored.media_preview_enabled);
}

#[test]
fn 拡大表示の最大サイズはバックアップに含まれ復元すると設定が戻る() {
    let mut settings = sample_settings();
    settings.global_settings.media_preview_max_size = MediaPreviewMaxSize::Small;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();
    assert_eq!(out["globalSettings"]["mediaPreviewMaxSize"], json!("small"));

    let bytes = serde_json::to_vec(&file).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");
    let current = GlobalSettingsData {
        media_preview_max_size: MediaPreviewMaxSize::Large,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);
    assert_eq!(restored.media_preview_max_size, MediaPreviewMaxSize::Small);
}

#[test]
fn 最大サイズの値がない古いバックアップを復元すると大になる() {
    let mut v = envelope(vec![]);
    v["globalSettings"] = json!({ "theme": "dark" });
    let bytes = serde_json::to_vec(&v).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");

    let current = GlobalSettingsData {
        media_preview_max_size: MediaPreviewMaxSize::Small,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);

    assert_eq!(restored.media_preview_max_size, MediaPreviewMaxSize::Large);
}

#[test]
fn 最大サイズが不正な値のバックアップは拒否されず大に丸められる() {
    for invalid in [json!(""), json!("huge"), json!(123), Value::Null] {
        let mut v = envelope(vec![]);
        v["globalSettings"] = json!({ "theme": "dark", "mediaPreviewMaxSize": invalid });
        let bytes = serde_json::to_vec(&v).unwrap();
        let parsed = parse_backup(&bytes).expect("拒否されない");

        let current = GlobalSettingsData {
            media_preview_max_size: MediaPreviewMaxSize::Small,
            ..GlobalSettingsData::default()
        };
        let restored = parsed.global_settings.apply_onto(&current);

        assert_eq!(
            restored.media_preview_max_size,
            MediaPreviewMaxSize::Large,
            "{invalid}"
        );
    }
}

#[test]
fn ポップアップの位置とサイズの選択はバックアップに含まれ復元で戻る() {
    let mut settings = sample_settings();
    settings.global_settings.popup_window_bounds_mode = PopupWindowBoundsMode::Restore;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();
    assert_eq!(
        out["globalSettings"]["popupWindowBoundsMode"],
        json!("restore")
    );

    let bytes = serde_json::to_vec(&file).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");
    let current = GlobalSettingsData {
        popup_window_bounds_mode: PopupWindowBoundsMode::Fixed,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);
    assert_eq!(
        restored.popup_window_bounds_mode,
        PopupWindowBoundsMode::Restore
    );
}

#[test]
fn ポップアップの位置とサイズの値がない古いバックアップを復元すると従来どおりになる() {
    let mut v = envelope(vec![]);
    v["globalSettings"] = json!({ "theme": "dark" });
    let bytes = serde_json::to_vec(&v).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");

    let current = GlobalSettingsData {
        popup_window_bounds_mode: PopupWindowBoundsMode::Restore,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);

    assert_eq!(
        restored.popup_window_bounds_mode,
        PopupWindowBoundsMode::Fixed
    );
}

#[test]
fn ポップアップの位置とサイズが不正な値のバックアップは拒否されず従来どおりに丸められる() {
    for invalid in [json!(""), json!("unknown"), json!(123), Value::Null] {
        let mut v = envelope(vec![]);
        v["globalSettings"] = json!({ "theme": "dark", "popupWindowBoundsMode": invalid });
        let bytes = serde_json::to_vec(&v).unwrap();
        let parsed = parse_backup(&bytes).expect("拒否されない");

        let current = GlobalSettingsData {
            popup_window_bounds_mode: PopupWindowBoundsMode::Restore,
            ..GlobalSettingsData::default()
        };
        let restored = parsed.global_settings.apply_onto(&current);

        assert_eq!(
            restored.popup_window_bounds_mode,
            PopupWindowBoundsMode::Fixed,
            "{invalid}"
        );
    }
}

#[test]
fn バックアップに自動更新の動作の設定が含まれ復元で反映される() {
    let mut settings = sample_settings();
    settings.global_settings.auto_reload_timing = AutoReloadTiming::Strict;
    settings.global_settings.auto_reload_skip_when_inactive = true;
    settings.global_settings.auto_reload_skip_when_minimized = false;
    settings.global_settings.auto_reload_skip_hidden_columns = true;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();
    assert_eq!(out["globalSettings"]["autoReloadTiming"], json!("strict"));
    assert_eq!(
        out["globalSettings"]["autoReloadSkipWhenInactive"],
        json!(true)
    );
    assert_eq!(
        out["globalSettings"]["autoReloadSkipWhenMinimized"],
        json!(false)
    );
    assert_eq!(
        out["globalSettings"]["autoReloadSkipHiddenColumns"],
        json!(true)
    );

    let bytes = serde_json::to_vec(&file).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");
    let restored = parsed
        .global_settings
        .apply_onto(&GlobalSettingsData::default());
    assert_eq!(restored.auto_reload_timing, AutoReloadTiming::Strict);
    assert!(restored.auto_reload_skip_when_inactive);
    assert!(!restored.auto_reload_skip_when_minimized);
    assert!(restored.auto_reload_skip_hidden_columns);
}

#[test]
fn 新しい設定項目の無い古いバックアップを復元すると厳密で見送る条件がすべてオフになる() {
    let mut v = envelope(vec![]);
    v["globalSettings"] = json!({ "theme": "dark" });
    let bytes = serde_json::to_vec(&v).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");

    let current = GlobalSettingsData {
        auto_reload_timing: AutoReloadTiming::Jitter,
        auto_reload_skip_when_inactive: true,
        auto_reload_skip_when_minimized: true,
        auto_reload_skip_hidden_columns: true,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);

    assert_eq!(restored.auto_reload_timing, AutoReloadTiming::Strict);
    assert!(!restored.auto_reload_skip_when_inactive);
    assert!(!restored.auto_reload_skip_when_minimized);
    assert!(!restored.auto_reload_skip_hidden_columns);
}

#[test]
fn バックアップから回数が復元される() {
    let mut settings = sample_settings();
    settings.global_settings.auto_reload_account_max_starts = 8;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();
    assert_eq!(
        out["globalSettings"]["autoReloadAccountMaxStarts"],
        json!(8)
    );

    let bytes = serde_json::to_vec(&file).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");
    let current = GlobalSettingsData {
        auto_reload_account_max_starts: 4,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);
    assert_eq!(restored.auto_reload_account_max_starts, 8);
}

#[test]
fn 回数の無い古いバックアップを復元すると4回になる() {
    let mut v = envelope(vec![]);
    v["globalSettings"] = json!({ "theme": "dark" });
    let bytes = serde_json::to_vec(&v).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");

    let current = GlobalSettingsData {
        auto_reload_account_max_starts: 8,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);
    assert_eq!(restored.auto_reload_account_max_starts, 4);
}

#[test]
fn 回数が不正なバックアップも復元できる() {
    let cases = [
        (json!(99), 12),
        (json!(0), 1),
        (json!(3.6), 4),
        (json!("文字列"), 4),
        (Value::Null, 4),
    ];
    for (stored, expected) in cases {
        let mut v = envelope(vec![]);
        v["globalSettings"] = json!({
            "theme": "dark",
            "ngWords": ["foo"],
            "autoReloadAccountMaxStarts": stored
        });
        let bytes = serde_json::to_vec(&v).unwrap();
        let parsed = parse_backup(&bytes).expect("読み込める");
        let restored = parsed
            .global_settings
            .apply_onto(&GlobalSettingsData::default());
        assert_eq!(
            restored.auto_reload_account_max_starts, expected,
            "{stored}"
        );
        assert_eq!(restored.theme, "dark");
        assert_eq!(restored.ng_words, vec!["foo".to_string()]);
    }
}

#[test]
fn 非アクティブでも拡大表示する設定はバックアップから復元される() {
    let mut settings = sample_settings();
    settings.global_settings.media_preview_while_inactive = true;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();
    assert_eq!(
        out["globalSettings"]["mediaPreviewWhileInactive"],
        json!(true)
    );

    let bytes = serde_json::to_vec(&file).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");
    let restored = parsed
        .global_settings
        .apply_onto(&GlobalSettingsData::default());
    assert!(restored.media_preview_while_inactive);
}

#[test]
fn 非アクティブでも拡大表示する設定の値がない古いバックアップを復元するとoffになる() {
    let mut v = envelope(vec![]);
    v["globalSettings"] = json!({ "theme": "dark" });
    let bytes = serde_json::to_vec(&v).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");

    let current = GlobalSettingsData {
        media_preview_while_inactive: true,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);

    assert!(!restored.media_preview_while_inactive);
}

#[test]
fn 拡大表示の動画の音の設定はバックアップから復元される() {
    let mut settings = sample_settings();
    settings.global_settings.media_preview_sound = false;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();
    assert_eq!(out["globalSettings"]["mediaPreviewSound"], json!(false));

    let bytes = serde_json::to_vec(&file).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");
    let restored = parsed
        .global_settings
        .apply_onto(&GlobalSettingsData::default());
    assert!(!restored.media_preview_sound);
}

#[test]
fn 拡大表示の動画の音の設定の値がない古いバックアップを復元するとonになる() {
    let mut v = envelope(vec![]);
    v["globalSettings"] = json!({ "theme": "dark" });
    let bytes = serde_json::to_vec(&v).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");

    let current = GlobalSettingsData {
        media_preview_sound: false,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);

    assert!(restored.media_preview_sound);
}

#[test]
fn 拡大表示の動画の音の設定が真偽値でないバックアップは拒否される() {
    for invalid in [json!("yes"), json!(0), Value::Null] {
        let mut v = envelope(vec![]);
        v["globalSettings"] = json!({ "theme": "dark", "mediaPreviewSound": invalid });
        let bytes = serde_json::to_vec(&v).unwrap();

        assert!(parse_backup(&bytes).is_err(), "{invalid}");
    }
}

#[test]
fn エクスポートしたファイルはそのまま読み込める() {
    let file = build_export(&sample_settings(), "1.0.0", "2026-01-01T00:00:00Z");
    let bytes = serde_json::to_vec_pretty(&file).unwrap();

    let parsed = parse_backup(&bytes).expect("往復できる");

    assert_eq!(
        serde_json::to_value(&parsed).unwrap(),
        serde_json::to_value(&file).unwrap()
    );
}

mod properties {
    use super::*;
    use proptest::prelude::*;

    proptest! {
        #[test]
        fn 任意のスキーマバージョンでもパニックしない(raw in "[-0-9.eE\"a-z]{0,24}") {
            let text = format!(
                "{{\"format\":\"{BACKUP_FORMAT}\",\"schemaVersion\":{raw},\"accounts\":[],\"columns\":[]}}"
            );
            let _ = parse_backup(text.as_bytes());
        }

        #[test]
        fn 任意のバイト列でもパニックしない(bytes in proptest::collection::vec(any::<u8>(), 0..512)) {
            let _ = parse_backup(&bytes);
        }
    }
}

#[test]
fn 未対応のテーマと倍率は理由コードで拒否される() {
    for (key, value, field, reason) in [
        ("theme", "neon", "globalSettings.theme", "themeUnsupported"),
        (
            "columnScale",
            "huge",
            "globalSettings.columnScale",
            "columnScaleUnsupported",
        ),
    ] {
        let mut v = envelope(vec![]);
        v["globalSettings"] = json!({ key: value });

        match parse_value(&v) {
            Err(BackupError::InvalidField {
                field: f,
                reason: r,
            }) => {
                assert_eq!((f.as_str(), r.as_str()), (field, reason));
            }
            other => panic!("InvalidField を期待: {other:?}"),
        }
    }
}

#[test]
fn 古いスキーマバージョンは理由コードで拒否される() {
    match migrate_to_current(json!({}), 0) {
        Err(BackupError::InvalidField { field, reason }) => {
            assert_eq!(field, "schemaVersion");
            assert_eq!(reason, "schemaVersionTooOld");
        }
        other => panic!("InvalidField を期待: {other:?}"),
    }
}

#[test]
fn 不正なスキーマバージョンの形式エラーは理由コードを持つ() {
    let text = format!(
        "{{\"format\":\"{BACKUP_FORMAT}\",\"schemaVersion\":\"1\",\"accounts\":[],\"columns\":[]}}"
    );

    match parse_backup(text.as_bytes()) {
        Err(BackupError::InvalidField { field, reason }) => {
            assert_eq!(field, "schemaVersion");
            assert_eq!(reason, "schemaVersionInvalid");
        }
        other => panic!("InvalidField を期待: {other:?}"),
    }
}

#[test]
fn バックアップのエラーjsonに日本語の文章が含まれない() {
    let errors = [
        BackupError::InvalidField {
            field: "columns.id".to_string(),
            reason: "idUnsafe".to_string(),
        },
        io_coded("selectionCancelled", ""),
        io_coded("unexpectedReply", "Saved"),
    ];

    for error in errors {
        let text = serde_json::to_string(&error).unwrap();
        assert!(text.is_ascii(), "ASCII のみ: {text}");
    }
}

#[test]
fn 保存された値が無いときピンはオンになる_復元するバックアップにキーが無い() {
    let mut v = envelope(vec![]);
    v["globalSettings"] = json!({ "theme": "dark" });
    let bytes = serde_json::to_vec(&v).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");

    let current = GlobalSettingsData {
        compose_keep_open: false,
        ..GlobalSettingsData::default()
    };
    let restored = parsed.global_settings.apply_onto(&current);

    assert!(restored.compose_keep_open);
}

#[test]
fn ピンの値はバックアップに含まれて復元される() {
    let mut settings = sample_settings();
    settings.global_settings.compose_keep_open = false;

    let file = build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");
    let out: Value = serde_json::to_value(&file).unwrap();
    assert_eq!(out["globalSettings"]["composeKeepOpen"], json!(false));

    let bytes = serde_json::to_vec(&file).unwrap();
    let parsed = parse_backup(&bytes).expect("読み込める");
    let restored = parsed
        .global_settings
        .apply_onto(&GlobalSettingsData::default());
    assert!(!restored.compose_keep_open);
}

#[test]
fn 数値が小数や範囲外のバックアップは補正して読み込める() {
    let mut value = envelope(vec![column_json("c1", "A")]);
    value["columns"][0]["settings"] = json!({ "autoReloadInterval": 60.5 });
    value["globalSettings"] = json!({
        "defaultAutoReloadInterval": -5,
        "mobileSwipeAreaHeight": 20.5,
        "mobileSwipeAreaOpacity": 300,
        "mobileColumnCount": 9.5,
    });

    let parsed = parse_value(&value).expect("補正して読み込める");

    assert_eq!(parsed["columns"][0]["settings"]["autoReloadInterval"], 61);
    let global = &parsed["globalSettings"];
    assert_eq!(global["defaultAutoReloadInterval"], 600);
    assert_eq!(global["mobileSwipeAreaHeight"], 21);
    assert_eq!(global["mobileSwipeAreaOpacity"], 100);
    assert_eq!(global["mobileColumnCount"], 6);
}

/// 書き出したバイト列を読み込む。
fn export_and_parse(settings: &AppSettingsData) -> Result<Value, BackupError> {
    let bytes = encode_export(settings, "1.0.0", "2026-01-01T00:00:00Z")?;
    parse_backup(&bytes).map(|file| serde_json::to_value(&file).unwrap())
}

fn settings_with_url(page_type: &str, url: &str) -> AppSettingsData {
    let mut settings = sample_settings();
    settings.columns[0].page_type = page_type.to_string();
    settings.columns[0].custom_url = Some(url.to_string());
    let preset_column = settings.columns[0].clone();
    settings.global_settings.presets = vec![ColumnPresetData {
        id: "preset-url".to_string(),
        name: "URL".to_string(),
        columns: vec![preset_column],
    }];
    settings
}

#[test]
fn スキームの無いurlのカラムがある設定を書き出しても読み込める() {
    for page_type in ["custom", "external"] {
        for (url, expected) in [
            ("example.com", "https://example.com"),
            ("example.com:8080/a", "https://example.com:8080/a"),
            ("localhost:3000/a", "https://localhost:3000/a"),
            ("//example.com/a", "https://example.com/a"),
            (
                "example.com/?u=https://a",
                "https://example.com/?u=https://a",
            ),
            (" https://a.example/ ", "https://a.example/"),
            ("http://example.com/x", "http://example.com/x"),
        ] {
            let parsed = export_and_parse(&settings_with_url(page_type, url))
                .unwrap_or_else(|e| panic!("{url}: {e:?}"));
            assert_eq!(parsed["columns"][0]["customUrl"], expected);
            let preset = &parsed["globalSettings"]["presets"][0];
            assert_eq!(preset["columns"][0]["customUrl"], expected);
        }
    }
}

#[test]
fn 直せないurlのカラムはurlだけを省いて書き出され読み込める() {
    for url in [
        "not a url",
        "tauri",
        "12345",
        "javascript:alert(1)",
        "mailto:a@b.com",
        "ftp://example.com/",
        "/etc/passwd",
        "https://",
    ] {
        let settings = settings_with_url("external", url);
        let parsed = export_and_parse(&settings).unwrap_or_else(|e| panic!("{url}: {e:?}"));
        assert_eq!(
            parsed["columns"].as_array().unwrap().len(),
            settings.columns.len()
        );
        assert_eq!(parsed["columns"][0].get("customUrl"), None, "{url}");
    }
}

#[test]
fn 長すぎるurlのカラムはurlだけを省いて書き出される() {
    let url = format!("https://example.com/{}", "a".repeat(2048));
    let parsed = export_and_parse(&settings_with_url("custom", &url)).unwrap();
    assert_eq!(parsed["columns"][0].get("customUrl"), None);
}

#[test]
fn 長すぎるアカウント名とプリセット名は100文字に切って書き出され読み込める() {
    let mut settings = settings_with_url("custom", "https://example.com/");
    settings.accounts[0].label = "あ".repeat(101);
    settings.global_settings.presets[0].name = "い".repeat(150);

    let parsed = export_and_parse(&settings).expect("読み込める");

    assert_eq!(parsed["accounts"][0]["label"], "あ".repeat(100));
    let preset = &parsed["globalSettings"]["presets"][0];
    assert_eq!(preset["name"], "い".repeat(100));
}

#[test]
fn 件数の上限を超える設定は書き出しがエラーになる() {
    let mut settings = sample_settings();
    settings.columns = vec![settings.columns[0].clone(); MAX_COLUMNS + 1];

    let result = encode_export(&settings, "1.0.0", "2026-01-01T00:00:00Z");

    assert!(matches!(
        result,
        Err(BackupError::LimitExceeded { ref field, .. }) if field == "columns"
    ));
}
