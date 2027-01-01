//! カラムのページに、閉じてよい状態か（入力途中・音の出る再生）を尋ねる。

use crate::commands::app_error::AppError;

/// ページの状態を尋ねるスクリプト。起動スクリプトには入れず、尋ねるたびに評価する。
#[cfg(desktop)]
const QUERY_SCRIPT: &str = concat!(
    include_str!("../../inject/column_activity.js"),
    "\nwindow.__mcxColumnActivity();"
);

/// ページが答えるのを待つ時間。
#[cfg(desktop)]
const ANSWER_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[cfg_attr(mobile, allow(dead_code))] // mobile は問い合わせず、値を作らない
pub struct ColumnActivity {
    #[serde(rename = "hasDraft")]
    pub has_draft: bool,
    #[serde(rename = "playingAudio")]
    pub playing_audio: bool,
}

/// `eval_with_callback` が返す JSON を読む（純粋関数）。読み込み前のページの `null` や
/// 評価に失敗したときの空の値は、確かめられなかったとみなす。
#[cfg(any(desktop, test))]
fn parse_answer(json: &str) -> Result<ColumnActivity, AppError> {
    serde_json::from_str(json).map_err(|_| AppError::internal("column page is not ready"))
}

/// ページの回答を `timeout` まで待つ。
#[cfg(any(desktop, test))]
async fn wait_answer(
    answer: tokio::sync::oneshot::Receiver<String>,
    timeout: std::time::Duration,
) -> Result<ColumnActivity, AppError> {
    let json = tokio::time::timeout(timeout, answer)
        .await
        .map_err(|_| AppError::internal("column page did not answer in time"))?
        .map_err(|_| AppError::internal("column page is gone"))?;
    parse_answer(&json)
}

#[cfg(desktop)]
#[tauri::command]
pub async fn query_column_activity(
    caller: tauri::Webview,
    app: tauri::AppHandle,
    column_id: String,
) -> Result<ColumnActivity, AppError> {
    use tauri::Manager;

    crate::commands::require_main_caller(&caller).map_err(AppError::internal)?;
    let label = format!(
        "{}{}",
        crate::ipc_constants::labels::COLUMN_PREFIX,
        column_id
    );
    // Linux のカラムは WebviewWindow、他の OS は子 Webview
    let webview = app
        .get_webview_window(&label)
        .map(|window| AsRef::<tauri::Webview>::as_ref(&window).clone())
        .or_else(|| app.get_webview(&label))
        .ok_or_else(|| AppError::internal("column webview not found"))?;

    let (sender, receiver) = tokio::sync::oneshot::channel();
    let sender = std::sync::Mutex::new(Some(sender));
    webview
        .eval_with_callback(QUERY_SCRIPT, move |answer| {
            if let Some(sender) = sender.lock().expect("answer sender mutex poisoned").take() {
                // 時間切れで受け手がいなくなった後の回答は捨てる
                let _ = sender.send(answer);
            }
        })
        .map_err(AppError::internal)?;
    wait_answer(receiver, ANSWER_TIMEOUT).await
}

#[cfg(mobile)]
#[tauri::command]
pub async fn query_column_activity(
    caller: tauri::Webview,
    column_id: String,
) -> Result<ColumnActivity, AppError> {
    crate::commands::require_main_caller(&caller).map_err(AppError::internal)?;
    Err(AppError::internal(format!(
        "column activity is not available on mobile: {column_id}"
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn ページの回答の入力途中と再生を読み取る() {
        let answer = parse_answer(r#"{"hasDraft":true,"playingAudio":false}"#).unwrap();
        assert!(answer.has_draft);
        assert!(!answer.playing_audio);

        let answer = parse_answer(r#"{"hasDraft":false,"playingAudio":true}"#).unwrap();
        assert!(!answer.has_draft);
        assert!(answer.playing_audio);
    }

    #[test]
    fn 回答はjsのキー名で返す() {
        let json = serde_json::to_value(ColumnActivity {
            has_draft: true,
            playing_audio: false,
        })
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "hasDraft": true, "playingAudio": false })
        );
    }

    #[test]
    fn 読み込み前や壊れた回答は確かめられない扱いになる() {
        for json in [
            "",
            "null",
            "undefined",
            "{}",
            r#"{"hasDraft":true}"#,
            r#"{"hasDraft":"no","playingAudio":false}"#,
        ] {
            assert!(parse_answer(json).is_err(), "json={json:?}");
        }
    }

    #[tokio::test]
    async fn 時間内の回答を受け取る() {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        sender
            .send(r#"{"hasDraft":false,"playingAudio":false}"#.to_string())
            .unwrap();
        assert!(wait_answer(receiver, Duration::from_secs(1)).await.is_ok());
    }

    #[tokio::test]
    async fn 状態を時間内に確かめられないとエラーになる() {
        let (_sender, receiver) = tokio::sync::oneshot::channel::<String>();
        assert!(wait_answer(receiver, Duration::from_millis(10))
            .await
            .is_err());
    }

    #[tokio::test]
    async fn 回答する前にページが無くなるとエラーになる() {
        let (sender, receiver) = tokio::sync::oneshot::channel::<String>();
        drop(sender);
        assert!(wait_answer(receiver, Duration::from_secs(1)).await.is_err());
    }
}
