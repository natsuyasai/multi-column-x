//! ツイート作成ウィンドウ。
#[cfg(not(target_os = "android"))]
use super::builder::account_webview_window;
#[cfg(not(target_os = "android"))]
use super::parse_url;
use super::popup::{build_popup_init, PopupInit};
#[cfg(target_os = "android")]
use crate::commands::settings_store::load_use_x_app_for_compose;
use crate::ipc_constants::labels;
#[cfg(any(desktop, target_os = "android"))]
use crate::state::{decide_compose_action, AppState, ComposeAction, ComposeSession};
#[cfg(desktop)]
use std::path::PathBuf;
use tauri::AppHandle;
#[cfg(any(desktop, target_os = "android"))]
use tauri::Manager;
#[cfg(not(target_os = "android"))]
use tauri::WebviewUrl;

// Android / iOS のコンポーズ遷移先。
#[cfg(mobile)]
pub(super) const COMPOSE_URL: &str = "https://x.com/compose/post";

// PC は投稿してもページが移らないホームの投稿欄を使う。
#[cfg(desktop)]
const COMPOSE_HOME_URL: &str = "https://x.com/home";

/// X の投稿欄のあるページ（/home、/compose 配下、/i/foundmedia 配下）を表示中かどうかを判定する。
/// 真のときは再表示で読み込み直さない（連投・予約・GIF の選択の途中の書きかけを守るため）。
#[cfg(desktop)]
fn is_composer_page_url(url: &tauri::Url) -> bool {
    let path = url.path();
    // 狭い幅では付属の画面（連投・予約・GIF）がページとして開く
    let is_attached = ["/compose", "/i/foundmedia"].iter().any(|base| {
        path.strip_prefix(base)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    });
    url.scheme() == "https" && url.host_str() == Some("x.com") && (path == "/home" || is_attached)
}

/// 常駐の投稿ウィンドウを非表示にする。×と閉じる操作はどちらもここを通す。
#[cfg(desktop)]
pub(super) fn hide_compose_window(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    // 非表示の間に送信が終わっても、開き直した後に勝手に閉じないようにページへ知らせる。
    // 知らせるのに失敗しても隠す操作は続ける
    let _ = window.eval("window.__mcxComposeOnHidden?.()");
    window.hide()
}

/// デスクトップ用: ツイート作成ウィンドウを新規作成し、常駐状態（`AppState.compose`）に登録する。
/// ×ボタン（`CloseRequested`）では破棄せず非表示にする（常駐維持のため）。
/// 破棄はアプリ終了時（lib.rs）と置換時（アカウント切替）のみ行う。
/// 呼び出し元は `AppState::lock_compose_creation` を、既存の常駐の判定から持ち続けること。
/// 戻り値は新しく作成したウィンドウのラベル。
#[cfg(desktop)]
pub(super) fn create_compose_window(
    app: &AppHandle,
    account_id: &str,
    data_dir: PathBuf,
) -> Result<String, String> {
    const COMPOSE_WIDTH: f64 = 600.0;
    const COMPOSE_WINDOW_HEIGHT: f64 = 580.0; // コンテンツ 540px + ツールバー 40px

    let PopupInit {
        label: compose_label,
        init_script: popup_init,
    } = build_popup_init(app, labels::COMPOSE_PREFIX, account_id, "", false, None);

    let builder = account_webview_window(
        app,
        &compose_label,
        WebviewUrl::External(parse_url(COMPOSE_HOME_URL)?),
        &popup_init,
        data_dir,
    )
    .title(crate::commands::ui_language::current_ui_text(
        app,
        crate::commands::ui_language::UiText::WindowTitleCompose,
    ))
    .inner_size(COMPOSE_WIDTH, COMPOSE_WINDOW_HEIGHT)
    // X は幅 512px 未満で投稿欄を出さない。高さは予約の日時の画面が収まる大きさ
    .min_inner_size(540.0, 480.0);
    let mut builder = builder;

    if let Some(window) = app.get_window(labels::MAIN) {
        if let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) {
            let scale = window.scale_factor().unwrap_or(1.0);
            let center_x = pos.x as f64 + (size.width as f64 - COMPOSE_WIDTH * scale) / 2.0;
            let center_y =
                pos.y as f64 + (size.height as f64 - COMPOSE_WINDOW_HEIGHT * scale) / 2.0;
            builder = builder.position(center_x / scale, center_y / scale);
        }
    }

    let window = builder.build().map_err(|e| e.to_string())?;

    // ×ボタンで破棄せず非表示にする（常駐維持）。
    let app_handle = app.clone();
    let label_for_handler = compose_label.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if let Some(w) = app_handle.get_webview_window(&label_for_handler) {
                let _ = hide_compose_window(&w);
            }
        }
    });

    // 常駐状態を更新
    let state = app.state::<AppState>();
    *state.compose.lock().expect("compose mutex poisoned") = Some(ComposeSession {
        label: compose_label.clone(),
        account_id: account_id.to_string(),
    });

    Ok(compose_label)
}

#[cfg(desktop)]
#[tauri::command]
pub async fn open_compose_window(
    caller: tauri::Webview,
    app: AppHandle,
    #[allow(non_snake_case)] accountId: String,
    #[allow(non_snake_case)] dataDirectory: String,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let data_dir = PathBuf::from(&dataDirectory);

    let state = app.state::<AppState>();
    let _creating = state.lock_compose_creation();
    let action = {
        let guard = state.compose.lock().expect("compose mutex poisoned");
        decide_compose_action(guard.as_ref(), &accountId)
    };

    match action {
        ComposeAction::Reuse { label } => {
            if let Some(w) = app.get_webview_window(&label) {
                // 投稿欄のページを表示中なら遷移せず再表示のみ（下書きもそのまま維持）。
                // url() 取得失敗時は従来どおり遷移させる。
                let already_on_compose = w.url().is_ok_and(|u| is_composer_page_url(&u));
                if already_on_compose {
                    let _ = w.show();
                    let _ = w.set_focus();
                    return Ok(());
                }
                if w.eval(format!("location.href = '{COMPOSE_HOME_URL}';"))
                    .is_ok()
                {
                    let _ = w.show();
                    let _ = w.set_focus();
                    return Ok(());
                }
                // eval 失敗（WebProcess 死亡等）→ 作り直しへフォールバック。
                // close() は常駐用の CloseRequested ハンドラに拾われて非表示化されてしまう
                // （常駐 = prevent_close + hide の対象になっているため）ので、
                // 本当に破棄するには destroy() を使う。
                let _ = w.destroy();
            }
            // ウィンドウ実体が無い場合もそのまま作り直しへ
        }
        ComposeAction::Replace { old_label } => {
            if let Some(w) = app.get_webview_window(&old_label) {
                // 置換時は旧ウィンドウを本当に破棄する（close() だと hide() にすり替わる）。
                let _ = w.destroy();
            }
        }
        ComposeAction::CreateNew => {}
    }

    create_compose_window(&app, &accountId, data_dir)?;
    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn open_compose_window(
    caller: tauri::Webview,
    app: AppHandle,
    #[allow(non_snake_case)] accountId: String,
    #[allow(non_snake_case)] dataDirectory: String,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let PopupInit {
        label: compose_label,
        init_script: popup_init,
    } = build_popup_init(&app, labels::COMPOSE_PREFIX, &accountId, "", false, None);

    #[cfg(target_os = "android")]
    {
        let _ = (dataDirectory,);
        if load_use_x_app_for_compose(&app) {
            return crate::android_bridge::launch_compose_tweet_intent();
        }

        let state = app.state::<AppState>();
        let _creating = state.lock_compose_creation();
        let action = {
            let guard = state.compose.lock().expect("compose mutex poisoned");
            decide_compose_action(guard.as_ref(), &accountId)
        };

        match action {
            ComposeAction::Reuse { label } => {
                if matches!(
                    crate::android_bridge::reshow_popup_webview(&label, COMPOSE_URL),
                    Ok(true)
                ) {
                    return Ok(());
                }
                // 再表示に失敗（退避が見つからない／JNI エラー等）
                // → 常駐状態をクリアして新規作成へフォールスルーする。
                *state.compose.lock().expect("compose mutex poisoned") = None;
            }
            ComposeAction::Replace { old_label } => {
                // 退避中（hide）の旧常駐でも破棄する（Kotlin 側 removePopupWebView の退避分対応）。
                if let Err(e) = crate::android_bridge::remove_popup_webview(&old_label) {
                    log::warn!("failed to remove the previous native compose webview: {e}");
                }
            }
            ComposeAction::CreateNew => {}
        }

        crate::android_bridge::create_popup_webview(
            &compose_label,
            COMPOSE_URL,
            &popup_init,
            &accountId,
        )?;

        *state.compose.lock().expect("compose mutex poisoned") = Some(ComposeSession {
            label: compose_label,
            account_id: accountId,
        });

        Ok(())
    }

    #[cfg(not(target_os = "android"))]
    {
        let data_dir = std::path::PathBuf::from(&dataDirectory);
        account_webview_window(
            &app,
            &compose_label,
            WebviewUrl::External(parse_url(COMPOSE_URL)?),
            &popup_init,
            data_dir,
        )
        .build()
        .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[cfg(all(test, desktop))]
mod tests {
    use super::is_composer_page_url;

    fn parse(s: &str) -> tauri::Url {
        s.parse().expect("test url")
    }

    #[test]
    fn ホームと投稿の画面を表示中なら読み込み直さない() {
        for url in [
            "https://x.com/home",
            "https://x.com/compose/post",
            "https://x.com/compose/post/schedule",
            "https://x.com/compose/post?foo=1",
            "https://x.com/home#bar",
            "https://x.com/i/foundmedia",
            "https://x.com/i/foundmedia/search",
        ] {
            assert!(is_composer_page_url(&parse(url)), "{url}");
        }
    }

    #[test]
    fn 投稿欄以外のページを表示中ならホームへ移る() {
        for url in [
            "https://x.com/user/status/1",
            "https://example.com/home",
            "http://x.com/home",
            "https://twitter.com/home",
            "https://x.com/composer",
            "https://x.com/homes",
            "https://x.com/i/foundmediax",
        ] {
            assert!(!is_composer_page_url(&parse(url)), "{url}");
        }
    }

    /// 仕様「origin が https://x.com で pathname が /home・/compose・/compose/ 配下のときだけ true。
    /// クエリ・ハッシュの差異は無視」を広い入力域で検証する。
    mod properties {
        use super::*;
        use proptest::prelude::*;

        fn is_composer_path(path: &str) -> bool {
            path == "/home"
                || path == "/compose"
                || path.starts_with("/compose/")
                || path == "/i/foundmedia"
                || path.starts_with("/i/foundmedia/")
        }

        proptest! {
            #[test]
            fn 任意のクエリとハッシュを付けてもtrueのまま(
                q in "[a-z0-9=&_-]{0,30}",
                f in "[a-z0-9=&_-]{0,30}",
            ) {
                let url = parse(&format!("https://x.com/home?{q}#{f}"));
                prop_assert!(is_composer_page_url(&url));
            }

            #[test]
            fn compose配下の任意のパスはtrue(p in "[a-z0-9/_-]{0,30}") {
                let url = parse(&format!("https://x.com/compose/{p}"));
                prop_assert!(is_composer_page_url(&url));
            }

            #[test]
            fn 投稿欄のパス以外は常にfalse(p in "[a-z0-9/_-]{0,30}") {
                let url = parse(&format!("https://x.com/{p}"));
                prop_assume!(!is_composer_path(url.path()));
                prop_assert!(!is_composer_page_url(&url));
            }

            #[test]
            fn ホストがx_com以外なら常にfalse(h in "[a-z0-9-]{1,20}\\.(com|net|org)") {
                prop_assume!(h != "x.com");
                // "xn--" で始まる不正な punycode ラベル等は URL にならないため対象外
                let Ok(url) = format!("https://{h}/home").parse::<tauri::Url>() else {
                    return Ok(());
                };
                prop_assert!(!is_composer_page_url(&url));
            }
        }
    }
}
