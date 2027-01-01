//! 復元の置換処理（`restore.rs`）の単体テスト。
//! `backup/mod.rs` に `#[cfg(test)] mod restore_tests;` として配線する。
use std::fs;

use serde_json::{json, Value};

use super::format::BackupError;
use super::restore::{apply_with_snapshot, compute_new_settings, RestorePayload};
use crate::commands::settings::AppSettingsData;

/// 検証エラーのフィールド名と理由コードを取り出す。
fn invalid_reason<T: std::fmt::Debug>(result: &Result<T, BackupError>) -> (String, String) {
    match result {
        Err(BackupError::InvalidField { field, reason }) => (field.clone(), reason.clone()),
        other => panic!("InvalidField を期待: {other:?}"),
    }
}

fn assert_invalid<T: std::fmt::Debug>(result: &Result<T, BackupError>, field: &str, reason: &str) {
    assert_eq!(
        invalid_reason(result),
        (field.to_string(), reason.to_string())
    );
}

fn current_settings() -> AppSettingsData {
    serde_json::from_value(json!({
        "accounts": [
            {
                "id": "acc-1", "label": "既存", "dataDirectory": "/data/acc-1",
                "color": "#1d9bf0", "createdAt": "2026-01-01T00:00:00Z", "xUserId": "111"
            }
        ],
        "columns": [
            {
                "id": "old-1", "accountId": "acc-1", "pageType": "home",
                "width": 350.0, "order": 0, "settings": {}
            }
        ],
        "globalSettings": {
            "theme": "light",
            "windowBounds": { "x": 5.0, "y": 6.0, "width": 700.0, "height": 500.0 },
            "pendingDataDirectoryDeletions": ["/data/pending"]
        }
    }))
    .unwrap()
}

fn column(id: &str, account_id: &str) -> Value {
    json!({
        "id": id, "accountId": account_id, "pageType": "home",
        "width": 350.0, "order": 0, "settings": {}
    })
}

fn external(id: &str, url: &str) -> Value {
    json!({
        "id": id, "accountId": id, "pageType": "external", "customUrl": url,
        "width": 350.0, "order": 0, "settings": {}
    })
}

fn payload(columns: Vec<Value>, global_settings: Value) -> RestorePayload {
    serde_json::from_value(json!({
        "columns": columns,
        "globalSettings": global_settings
    }))
    .unwrap()
}

fn as_json(settings: &AppSettingsData) -> Value {
    serde_json::to_value(settings).unwrap()
}

#[test]
fn 復元後はカラムと設定がバックアップの内容に置き換わる() {
    let result = compute_new_settings(
        &current_settings(),
        payload(vec![column("new-1", "acc-1")], json!({ "theme": "dark" })),
    )
    .expect("置換できる");

    let out = as_json(&result);
    assert_eq!(out["columns"].as_array().unwrap().len(), 1);
    assert_eq!(out["columns"][0]["id"], "new-1");
    assert_eq!(out["globalSettings"]["theme"], "dark");
}

#[test]
fn 言語設定を含むバックアップを復元すると言語設定が復元される() {
    let result = compute_new_settings(
        &current_settings(),
        payload(vec![column("n", "acc-1")], json!({ "language": "en" })),
    )
    .unwrap();

    assert_eq!(as_json(&result)["globalSettings"]["language"], "en");
}

#[test]
fn 言語設定を含まない古いバックアップを復元すると言語設定は自動になる() {
    let mut current = current_settings();
    current.global_settings.language = "en".to_string();

    let result = compute_new_settings(
        &current,
        payload(vec![column("n", "acc-1")], json!({ "theme": "dark" })),
    )
    .unwrap();

    assert_eq!(as_json(&result)["globalSettings"]["language"], "auto");
}

#[test]
fn 復元してもアカウントは置き換わらない() {
    let before = as_json(&current_settings());

    let result = compute_new_settings(
        &current_settings(),
        payload(vec![column("n", "acc-1")], json!({})),
    )
    .unwrap();

    assert_eq!(as_json(&result)["accounts"], before["accounts"]);
}

#[test]
fn ペイロードにウィンドウ位置や削除待ち一覧があっても復元前の値が残る() {
    let result = compute_new_settings(
        &current_settings(),
        payload(
            vec![column("n", "acc-1")],
            json!({
                "windowBounds": { "x": 99.0, "y": 99.0, "width": 1.0, "height": 1.0 },
                "pendingDataDirectoryDeletions": ["/etc"]
            }),
        ),
    )
    .unwrap();

    let out = as_json(&result);
    assert_eq!(out["globalSettings"]["windowBounds"]["x"], 5.0);
    assert_eq!(out["globalSettings"]["windowBounds"]["width"], 700.0);
    assert_eq!(
        out["globalSettings"]["pendingDataDirectoryDeletions"],
        json!(["/data/pending"])
    );
}

#[test]
fn 復元してもハードウェアデコード設定とh264取得案内の拒否状態は端末側の値が保たれる() {
    let mut current = current_settings();
    current.global_settings.hardware_video_decode_enabled = false;
    current.global_settings.h264_download_prompt_dismissed = true;

    let result = compute_new_settings(
        &current,
        payload(
            vec![column("n", "acc-1")],
            json!({
                "hardwareVideoDecodeEnabled": true,
                "h264DownloadPromptDismissed": false
            }),
        ),
    )
    .unwrap();

    let out = as_json(&result);
    assert_eq!(out["globalSettings"]["hardwareVideoDecodeEnabled"], false);
    assert_eq!(out["globalSettings"]["h264DownloadPromptDismissed"], true);
}

#[test]
fn バックアップを復元してもネイティブ描画の設定は変わらない() {
    let mut current = current_settings();
    current.global_settings.linux_native_wayland_enabled = true;

    let result = compute_new_settings(
        &current,
        payload(
            vec![column("n", "acc-1")],
            json!({ "linuxNativeWaylandEnabled": false }),
        ),
    )
    .unwrap();

    let out = as_json(&result);
    assert_eq!(out["globalSettings"]["linuxNativeWaylandEnabled"], true);
}

#[test]
fn 休止の設定を持たないバックアップを復元しても休止の設定はオンのままである() {
    let mut current = current_settings();
    current.global_settings.column_suspend_enabled = true;

    let result =
        compute_new_settings(&current, payload(vec![column("n", "acc-1")], json!({}))).unwrap();

    let out = as_json(&result);
    assert_eq!(out["globalSettings"]["columnSuspendEnabled"], true);
}

#[test]
fn 復元してもアプリuiの表示サイズは端末側の値が保たれる() {
    let mut current = current_settings();
    current.global_settings.ui_scale = "large".to_string();

    let result = compute_new_settings(
        &current,
        payload(vec![column("n", "acc-1")], json!({ "uiScale": "small" })),
    )
    .unwrap();

    let out = as_json(&result);
    assert_eq!(out["globalSettings"]["uiScale"], "large");
}

#[test]
fn 復元ペイロードに2つの設定が無くても端末側の既定値のままである() {
    let result = compute_new_settings(
        &current_settings(),
        payload(vec![column("n", "acc-1")], json!({})),
    )
    .unwrap();

    let out = as_json(&result);
    assert_eq!(out["globalSettings"]["hardwareVideoDecodeEnabled"], true);
    assert_eq!(out["globalSettings"]["h264DownloadPromptDismissed"], false);
}

#[test]
fn 現在のアカウントに存在しないaccountidを持つカラムは拒否される() {
    let result = compute_new_settings(
        &current_settings(),
        payload(vec![column("n", "unknown-account")], json!({})),
    );

    assert_invalid(&result, "columns.accountId", "accountMissing");
}

#[test]
fn 外部カラムのaccountidが自身のidと異なると拒否される() {
    let mut ext = external("e1", "https://example.com/");
    ext["accountId"] = json!("acc-1");

    let result = compute_new_settings(&current_settings(), payload(vec![ext], json!({})));

    assert_invalid(&result, "columns.accountId", "externalAccountIdMismatch");
}

#[test]
fn アカウントが1件も無くても外部カラムは復元できる() {
    let mut current = current_settings();
    current.accounts.clear();
    current.columns.clear();
    let restored = compute_new_settings(
        &current,
        payload(vec![external("e1", "https://example.com/")], json!({})),
    )
    .unwrap();
    assert_eq!(as_json(&restored)["columns"][0]["id"], "e1");
    assert_eq!(as_json(&restored)["accounts"], json!([]));
}

#[test]
fn 外部カラムのhttp_https以外のurlは拒否される() {
    let result = compute_new_settings(
        &current_settings(),
        payload(vec![external("e1", "javascript:alert(1)")], json!({})),
    );

    assert_invalid(&result, "columns.customUrl", "urlSchemeUnsupported");
}

#[test]
fn パス区切りや親ディレクトリ参照を含むカラムidは拒否される() {
    for bad in ["../x", "a/b", "a\\b", ""] {
        let result = compute_new_settings(
            &current_settings(),
            payload(vec![column(bad, "acc-1")], json!({})),
        );

        assert_invalid(&result, "columns.id", "idUnsafe");
    }
}

#[test]
fn ペイロード内で重複するカラムidは拒否される() {
    let result = compute_new_settings(
        &current_settings(),
        payload(
            vec![column("dup", "acc-1"), column("dup", "acc-1")],
            json!({}),
        ),
    );

    assert_invalid(&result, "columns.id", "idDuplicate");
}

#[test]
fn カラム数が上限を超えると拒否される() {
    let columns = (0..=super::format::MAX_COLUMNS)
        .map(|i| column(&format!("c{i}"), "acc-1"))
        .collect();

    let result = compute_new_settings(&current_settings(), payload(columns, json!({})));

    assert!(matches!(result, Err(BackupError::LimitExceeded { .. })));
}

#[test]
fn 退避が成功すると現在の設定が退避ファイルに保存され置換結果が返る() {
    let tmp = tempfile::tempdir().unwrap();
    let snapshot_dir = tmp.path().join("restore_snapshots");

    let result = apply_with_snapshot(
        &snapshot_dir,
        1_700_000_000,
        &current_settings(),
        payload(vec![column("new-1", "acc-1")], json!({ "theme": "dark" })),
    )
    .expect("復元できる");

    let entries: Vec<_> = fs::read_dir(&snapshot_dir).unwrap().collect();
    assert_eq!(entries.len(), 1);
    let saved: Value =
        serde_json::from_slice(&fs::read(entries[0].as_ref().unwrap().path()).unwrap()).unwrap();
    assert_eq!(saved, as_json(&current_settings()));
    assert_eq!(as_json(&result)["columns"][0]["id"], "new-1");
}

#[test]
fn 退避に失敗した場合は置換結果を返さない() {
    let tmp = tempfile::tempdir().unwrap();
    let blocked = tmp.path().join("restore_snapshots");
    fs::write(&blocked, b"file").unwrap();

    let result = apply_with_snapshot(
        &blocked,
        1_700_000_000,
        &current_settings(),
        payload(vec![column("new-1", "acc-1")], json!({})),
    );

    assert!(matches!(result, Err(BackupError::Io { .. })));
}

#[test]
fn ペイロードが不正な場合は退避ファイルも作られない() {
    let tmp = tempfile::tempdir().unwrap();
    let snapshot_dir = tmp.path().join("restore_snapshots");

    let result = apply_with_snapshot(
        &snapshot_dir,
        1_700_000_000,
        &current_settings(),
        payload(vec![column("../x", "acc-1")], json!({})),
    );

    assert!(result.is_err());
    assert!(!snapshot_dir.exists() || fs::read_dir(&snapshot_dir).unwrap().next().is_none());
}

#[test]
fn 復元先の既存カラムと同じidを持つカラムは拒否される() {
    let result = compute_new_settings(
        &current_settings(),
        payload(vec![column("old-1", "acc-1")], json!({})),
    );

    assert_invalid(&result, "columns.id", "idConflictsWithExisting");
}

#[test]
fn プリセット内カラムにも安全でないidや重複idは許されない() {
    let preset = |id: &str| {
        json!({
            "presets": [{
                "id": "p1", "name": "p",
                "columns": [column(id, "acc-1")]
            }]
        })
    };

    for bad in ["../x", "a/b", ""] {
        let result = compute_new_settings(
            &current_settings(),
            payload(vec![column("n", "acc-1")], preset(bad)),
        );
        assert_invalid(&result, "columns.id", "idUnsafe");
    }
    // 本体のカラムと同じ id も拒否される（読み込み時に同じ id になるため）
    let duplicated = compute_new_settings(
        &current_settings(),
        payload(vec![column("n", "acc-1")], preset("n")),
    );
    assert_invalid(&duplicated, "columns.id", "idDuplicate");
}

#[test]
fn プリセット内カラムも現在のアカウントに存在しない参照は拒否される() {
    let result = compute_new_settings(
        &current_settings(),
        payload(
            vec![column("n", "acc-1")],
            json!({
                "presets": [{
                    "id": "p1", "name": "p",
                    "columns": [column("pc", "unknown-account")]
                }]
            }),
        ),
    );

    assert_invalid(&result, "columns.accountId", "accountMissing");
}

#[test]
fn 既定アカウントは現在のアカウントに存在するものだけを許す() {
    let unknown = compute_new_settings(
        &current_settings(),
        payload(vec![], json!({ "defaultAccountId": "unknown-account" })),
    );
    assert_invalid(
        &unknown,
        "globalSettings.defaultAccountId",
        "accountMissing",
    );

    let known = compute_new_settings(
        &current_settings(),
        payload(vec![], json!({ "defaultAccountId": "acc-1" })),
    )
    .expect("存在するアカウントは許可される");
    assert_eq!(
        as_json(&known)["globalSettings"]["defaultAccountId"],
        "acc-1"
    );
}

#[test]
fn プリセットを含む設定が復元される() {
    let result = compute_new_settings(
        &current_settings(),
        payload(
            vec![column("n", "acc-1")],
            json!({
                "presets": [{
                    "id": "p1", "name": "復元プリセット",
                    "columns": [column("pc", "acc-1")]
                }]
            }),
        ),
    )
    .unwrap();

    let out = as_json(&result);
    assert_eq!(
        out["globalSettings"]["presets"][0]["name"],
        "復元プリセット"
    );
    assert_eq!(
        out["globalSettings"]["presets"][0]["columns"][0]["id"],
        "pc"
    );
}

#[test]
fn 検証エラーのjsonは理由コードとフィールドだけで文章を含まない() {
    let result = compute_new_settings(
        &current_settings(),
        payload(vec![column("../x", "acc-1")], json!({})),
    );

    let serialized = serde_json::to_value(result.unwrap_err()).unwrap();

    assert_eq!(
        serialized,
        json!({"kind": "invalidField", "field": "columns.id", "reason": "idUnsafe"})
    );
    assert!(serialized.to_string().is_ascii());
}

// 記憶の対象はデスクトップのポップアップウィンドウだけ
#[cfg(desktop)]
#[test]
fn 記憶したポップアップの位置とサイズはバックアップに含まれず復元で変わらない() {
    use super::format::build_export;
    use crate::commands::webview::popup_bounds::STORE_KEY;

    // 設定ファイルのストア相当のマップ（appSettings とは別のトップレベルキーに記憶値がある）
    let remembered = json!({ "x": 300, "y": 200, "width": 1000, "height": 700 });
    let mut store = serde_json::Map::new();
    store.insert(
        "appSettings".to_string(),
        serde_json::to_value(current_settings()).unwrap(),
    );
    store.insert(STORE_KEY.to_string(), remembered.clone());

    // バックアップ（appSettings だけから作る）に記憶値は含まれない
    let settings: AppSettingsData = serde_json::from_value(store["appSettings"].clone()).unwrap();
    let exported =
        serde_json::to_string(&build_export(&settings, "1.0.0", "2026-01-01T00:00:00Z")).unwrap();
    // 設定項目名 popupWindowBoundsMode と区別するため、引用符付きのキーで確かめる
    assert!(!exported.contains(&format!("\"{STORE_KEY}\"")));

    // 復元は appSettings だけを置き換え、記憶値のキーはそのまま残る
    let restored = compute_new_settings(
        &settings,
        payload(
            vec![column("n", "acc-1")],
            json!({ "popupWindowBoundsMode": "restore" }),
        ),
    )
    .unwrap();
    store.insert(
        "appSettings".to_string(),
        serde_json::to_value(&restored).unwrap(),
    );
    assert_eq!(store[STORE_KEY], remembered);
    assert_eq!(
        as_json(&restored)["globalSettings"]["popupWindowBoundsMode"],
        "restore"
    );
}
