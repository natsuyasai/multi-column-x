use proptest::prelude::*;

use super::*;
use crate::commands::media_preview::observation::has_content_changed;
use crate::commands::media_preview::page::preview_labels;
use crate::commands::media_preview::state::{
    Effect, Input, NewSession, PageEvent, PreviewContent, State,
};
use crate::commands::media_preview::PreviewKind;
use crate::commands::settings::MediaPreviewMaxSize;
use crate::commands::ui_language::UiLang;

const COLUMN: &str = "column-a";
const START: u64 = 1_000_000;
/// メインウィンドウの内側の大きさ。
const CONTENT: (f64, f64) = (1000.0, 800.0);
/// 上部バーの下の、左端のカラム。
const COLUMN_FRAME: Rect = Rect::new(0.0, 60.0, 400.0, 740.0);
/// カラムの中の元のメディアとカーソル（カラムの左上から）。
const MEDIA: Rect = Rect::new(20.0, 100.0, 200.0, 150.0);
const ON_MEDIA: (f64, f64) = (120.0, 170.0);
/// 十分に大きな 5:4 の画像（ウィンドウの内側と同じ縦横比）。
const LARGE: (f64, f64) = (5000.0, 4000.0);

fn view_of(frame: Rect, cursor: Option<(f64, f64)>) -> View {
    View::new(CONTENT, 1.0, frame, cursor)
}

fn column_view(cursor: Option<(f64, f64)>) -> View {
    view_of(COLUMN_FRAME, cursor)
}

/// `frame` のカラムの中の `media` に対する要求。座標はメイン UI の左上が原点の物理ピクセル。
fn session(view: ShowView, frame: Rect, media: Rect, request_id: u64) -> NewSession {
    NewSession {
        source: COLUMN.to_string(),
        request_id,
        content: PreviewContent {
            kind: PreviewKind::Photo,
            thumbnail_url: "https://pbs.twimg.com/media/a?name=small".to_string(),
            source_url: None,
            labels: preview_labels(UiLang::Ja),
            sound: true,
        },
        media: Rect::new(
            (frame.x + media.x) * view.scale,
            (frame.y + media.y) * view.scale,
            media.width * view.scale,
            media.height * view.scale,
        ),
        cursor: view.cursor,
        work_area: view.work_area,
        scale: view.scale,
        natural: LARGE,
        wait_started_at: START - 500,
        max_size: MediaPreviewMaxSize::Large,
        allow_inactive: false,
    }
}

/// 要求して読み込みが終わったときに置く矩形を返す。受け付けなければ None。
fn shown_rect(
    state: &mut State,
    new: NewSession,
    source_area: Option<SourceArea>,
    app_active: bool,
) -> Option<Rect> {
    let natural = new.natural;
    let effects = state.handle(Input::Show {
        new: Box::new(new),
        app_active,
        front: None,
        source_area,
        now: START,
    });
    let generation = effects.iter().find_map(|effect| match effect {
        Effect::Render { generation } => Some(*generation),
        _ => None,
    })?;
    let effects = state.handle(Input::Page {
        generation,
        event: PageEvent::Full(natural),
    });
    effects.iter().find_map(|effect| match effect {
        Effect::Place(rect) => Some(*rect),
        _ => None,
    })
}

/// カラムの画像の拡大表示を出す。`change` で要求の内容を変えられる。
fn show(frame: Rect, media: Rect, cursor: (f64, f64), change: impl Fn(&mut NewSession)) -> Rect {
    let view = view_of(frame, Some(cursor)).for_show().expect("要求元の上");
    let mut new = session(view, frame, media, 1);
    change(&mut new);
    shown_rect(&mut State::default(), new, view.source_area, true).expect("表示される")
}

fn visible_state(allow_inactive: bool) -> State {
    let view = column_view(Some(ON_MEDIA)).for_show().expect("要求元の上");
    let mut new = session(view, COLUMN_FRAME, MEDIA, 1);
    new.allow_inactive = allow_inactive;
    let mut state = State::default();
    shown_rect(&mut state, new, view.source_area, true).expect("表示される");
    state
}

fn tick(state: &mut State, view: TickView, app_active: bool, now: u64) -> Vec<Effect> {
    state.handle(Input::Tick {
        now,
        app_active,
        front: None,
        minimized: false,
        cursor: view.cursor,
        source_area: view.source_area,
    })
}

/// 監視 2 回分を反映し、閉じたかを返す。
fn closes_after_two_ticks(view: Option<View>) -> bool {
    let mut state = visible_state(false);
    assert!(tick(&mut state, tick_view(view), true, START + 100).is_empty());
    let effects = tick(&mut state, tick_view(view), true, START + 200);
    effects.contains(&Effect::Hide) && !state.has_session()
}

#[test]
fn 最大サイズはメインウィンドウの内側に対する割合になる() {
    for (max_size, width, height) in [
        (MediaPreviewMaxSize::Small, 400.0, 320.0),
        (MediaPreviewMaxSize::Medium, 600.0, 480.0),
        (MediaPreviewMaxSize::Large, 800.0, 640.0),
    ] {
        // 左端の小さなメディア。「大」でも右に収まる
        let narrow = Rect::new(0.0, 100.0, 40.0, 40.0);

        let rect = show(COLUMN_FRAME, narrow, (20.0, 120.0), |new| {
            new.max_size = max_size;
        });

        assert!(rect.width <= width + 1e-6, "{max_size:?} {rect:?}");
        assert!(rect.height <= height + 1e-6, "{max_size:?} {rect:?}");
        assert!((rect.width - width).abs() < 1e-6, "{max_size:?} {rect:?}");
        assert!(
            (rect.width / rect.height - LARGE.0 / LARGE.1).abs() < 1e-6,
            "{max_size:?} {rect:?}"
        );
    }
}

#[test]
fn 拡大表示はウィンドウの中の空きに応じて右か左か重なる位置に置かれる() {
    let small = |new: &mut NewSession| new.max_size = MediaPreviewMaxSize::Small;
    let right_column = Rect::new(600.0, 60.0, 400.0, 740.0);
    let full = Rect::new(0.0, 0.0, 1000.0, 800.0);

    let right = show(COLUMN_FRAME, MEDIA, ON_MEDIA, small);
    assert!(right.x >= MEDIA.right(), "{right:?}");

    let left = show(right_column, MEDIA, ON_MEDIA, small);
    assert!(left.right() <= right_column.x + MEDIA.x, "{left:?}");

    let cursor = (300.0, 400.0);
    let overlapping = show(full, full, cursor, small);
    assert!(overlapping.x > cursor.0, "{overlapping:?}");
    assert!(overlapping.right() <= full.right(), "{overlapping:?}");
}

#[test]
fn 非アクティブでも出す設定ならほかのアプリの操作中にも出る() {
    for (allow_inactive, expected) in [(true, true), (false, false)] {
        let view = column_view(Some(ON_MEDIA)).for_show().expect("要求元の上");
        let mut new = session(view, COLUMN_FRAME, MEDIA, 1);
        new.allow_inactive = allow_inactive;

        let rect = shown_rect(&mut State::default(), new, view.source_area, false);

        assert_eq!(rect.is_some(), expected, "{allow_inactive}");
    }
}

#[test]
fn カーソルの下が元のカラムだと確かめられなければ拡大表示を出さない() {
    assert!(column_view(None).for_show().is_err());
    // ウィンドウの外へ退避したカラム
    let hidden = Rect::new(-9999.0, 60.0, 400.0, 740.0);
    assert!(view_of(hidden, Some(ON_MEDIA)).for_show().is_err());
}

/// 部品の木。添字が部品で、値は親と親の中の位置。
/// 0 = ウィンドウ、1 = 容器、2 = 元のカラム、3 = 元のカラムの子、4 = 別のカラム。
/// 5 = アプリの別のウィンドウ。
const TREE: [Option<(usize, (f64, f64))>; 6] = [
    None,
    Some((0, (26.0, 23.0))),
    Some((1, (400.0, 60.0))),
    Some((2, (10.0, 20.0))),
    Some((1, (800.0, 60.0))),
    None,
];

#[test]
fn カーソルの下の部品が元のカラムかその子孫である場合だけ位置が分かる() {
    let offset = |hit: usize| {
        offset_in(hit, (5.0, 6.0), &2, |&window, (x, y)| {
            let (parent, position) = TREE[window]?;
            Some((parent, (x + position.0, y + position.1)))
        })
    };

    assert_eq!(offset(2), Some((5.0, 6.0)));
    assert_eq!(offset(3), Some((15.0, 26.0)));
    // ウィンドウの余白・容器・別のカラム・アプリの別のウィンドウ
    for other in [0, 1, 4, 5] {
        assert_eq!(offset(other), None, "{other}");
    }
}

#[test]
fn カーソルと範囲は要求元の配置に足して拡大率を掛けた物理ピクセルになる() {
    let frame = Rect::new(-100.0, 60.0, 400.0, 740.0);

    let view = View::new(CONTENT, 2.0, frame, Some((150.0, 40.0)))
        .for_show()
        .expect("一部は見えている");

    assert_eq!(view.cursor, (100.0, 200.0));
    assert_eq!(view.work_area, Rect::new(0.0, 0.0, 2000.0, 1600.0));
    assert_eq!(view.content, Some(view.work_area));
    assert_eq!(view.scale, 2.0);
    let area = view.source_area.expect("範囲がある");
    assert_eq!(area.frame, Rect::new(-200.0, 120.0, 800.0, 1480.0));
    assert_eq!(area.visible, Rect::new(0.0, 120.0, 600.0, 1480.0));
}

#[test]
fn カーソルが元のメディアや元のカラムから離れると拡大表示が閉じる() {
    // 元のカラムの中の、元のメディアの外
    assert!(closes_after_two_ticks(Some(column_view(Some((
        120.0, 600.0
    ))))));
    // ウィンドウの外、またはアプリの別のウィンドウや別のカラムの上（どれも要求元ではない）
    assert!(closes_after_two_ticks(Some(column_view(None))));
    // 要求元が無くなるなどで観測できない
    assert!(closes_after_two_ticks(None));
    assert!(!closes_after_two_ticks(Some(column_view(Some(ON_MEDIA)))));
}

#[test]
fn メインウィンドウの内側の大きさが変わると拡大表示が閉じる() {
    let shown = column_view(Some(ON_MEDIA)).for_show().expect("要求元の上");
    let resized = View::new((1000.0, 790.0), 1.0, COLUMN_FRAME, Some(ON_MEDIA));
    let rescaled = View::new(CONTENT, 2.0, COLUMN_FRAME, Some(ON_MEDIA));
    let changed = |view: View| has_content_changed(shown.content, tick_view(Some(view)).content);

    assert!(changed(resized));
    assert!(changed(rescaled));
    // カーソルが外れただけでは大きさの変化とみなさない
    assert!(!changed(column_view(None)));

    let effects = visible_state(false).handle(Input::MainWindowChanged);
    assert!(effects.contains(&Effect::Hide));
}

#[test]
fn ほかのアプリへ切り替えたときは設定に従って閉じるか出たままになる() {
    for (allow_inactive, stays) in [(false, false), (true, true)] {
        let mut state = visible_state(allow_inactive);
        let view = tick_view(Some(column_view(Some(ON_MEDIA))));

        for step in 1..=3 {
            tick(&mut state, view, false, START + 100 * step);
        }

        assert_eq!(state.has_session(), stays, "{allow_inactive}");
    }
}

#[test]
fn 拡大ページ以外への移動と新しい窓は許さない() {
    use PolicyDecisionType::{NavigationAction, NewWindowAction, Response};

    for kind in [NavigationAction, Response] {
        assert!(is_allowed(kind, Some(page::PAGE_URL)), "{kind:?}");
        for uri in [
            "https://x.com/home",
            "https://pbs.twimg.com/media/a.jpg",
            "mcxpreview://localhost/page.js",
            "about:blank",
            "",
        ] {
            assert!(!is_allowed(kind, Some(uri)), "{kind:?} {uri}");
        }
        assert!(!is_allowed(kind, None), "{kind:?}");
    }
    assert!(!is_allowed(NewWindowAction, Some(page::PAGE_URL)));
}

/// 関数の本体（次の関数の手前まで）を返す。
fn body_of(name: &str) -> &'static str {
    let (_, rest) = include_str!("native.rs")
        .split_once(&format!("fn {name}("))
        .unwrap_or_else(|| panic!("{name} が見つからない"));
    rest.split("\nfn ").next().unwrap_or(rest)
}

/// `steps` がこの順に現れることを確かめる。
fn assert_in_order(body: &str, steps: &[&str]) {
    let mut rest = body;
    for step in steps {
        rest = rest
            .split_once(step)
            .unwrap_or_else(|| panic!("`{step}` がこの順に無い"))
            .1;
    }
}

#[test]
fn 表示のたびに最前面へ付け直し表示した後に入力領域を空にする() {
    assert_in_order(
        body_of("show_on_top"),
        &[
            "!webview.get_visible() || is_covered(webview)",
            "attach_last(",
            "webview.show()",
            "run_script(webview, REPAINT_SCRIPT)",
            "pass_input_through(webview)",
        ],
    );
    assert_in_order(
        body_of("attach_last"),
        &["container.remove(webview)", "container.put(webview"],
    );
    assert_in_order(
        body_of("pass_input_through"),
        &["input_shape_combine_region(&gtk::cairo::Region::create(), 0, 0)"],
    );
}

#[test]
fn 表示中に現れたカラムに覆われたときだけ手前へ戻す() {
    let (preview, column, main) = ("preview", "column", "main");
    assert!(is_front(&preview, &[preview, column, main]));
    assert!(!is_front(&preview, &[column, preview, main]));
    assert!(!is_front(&preview, &[]));

    assert_in_order(
        body_of("keep_on_top"),
        &[
            "if !is_covered(&webview)",
            "attach_last(",
            "run_script(&webview, REPAINT_SCRIPT)",
            "pass_input_through(&webview)",
        ],
    );
    let actor = include_str!("actor.rs");
    let (_, tick) = actor.split_once("    fn tick(&mut self) {").unwrap();
    let tick = tick.split("\n    }\n").next().unwrap();
    assert_in_order(tick, &["Input::Tick", "self.visible", "keep_on_top()"]);
}

#[test]
fn 表示に失敗した部品は隠して破棄し次の表示で作り直す() {
    assert_in_order(
        body_of("discard_on_error"),
        &["if shown.is_err()", "webview.hide()", "destroy_on_main()"],
    );
    assert_in_order(body_of("show_at"), &["discard_on_error(", "show_on_top("]);
    assert_in_order(
        body_of("keep_on_top"),
        &["discard_on_error(", "pass_input_through("],
    );
    // 登録を外すので、次の表示では作成済みと判定されない
    assert!(body_of("destroy_on_main").contains("PREVIEW.take()"));
}

#[test]
fn 拡大表示は一時的な保存先を使いフォーカスを取らず外への経路を持たない() {
    let create = body_of("create_on_main");
    for required in [
        "WebContext::new_ephemeral()",
        "download.cancel()",
        "restrict(&webview)",
        "set_can_focus(false)",
        "set_focus_on_click(false)",
        "set_no_show_all(true)",
    ] {
        assert!(create.contains(required), "`{required}` が無い");
    }
    let restrict = body_of("restrict");
    for required in [
        "connect_decide_policy",
        "connect_create(|_, _| None)",
        "request.deny()",
    ] {
        assert!(restrict.contains(required), "`{required}` が無い");
    }
    // Tauri の WebView にすると、メイン UI 用の権限が付く
    for forbidden in ["add_child", "WebviewBuilder", "script_message_handler"] {
        let code = include_str!("native.rs");
        assert!(!code.contains(forbidden), "`{forbidden}` を使っている");
    }
    // ヘッダが無いと CSP が効かない
    assert!(body_of("serve_page").contains("set_http_headers(headers)"));
}

prop_compose! {
    /// ウィンドウの内側と、その中に一部でも見えているカラム、その見えている部分にあるカーソル。
    fn placed_column()(
        content in (200u32..4000, 200u32..3000),
        scale in 1u32..4,
        size in (50.0..1500.0_f64, 50.0..3000.0_f64),
        position in (0.0..1.0_f64, 0.0..1.0_f64),
        cursor in (0.0..1.0_f64, 0.0..1.0_f64),
    ) -> ((f64, f64), f64, Rect, (f64, f64)) {
        let content = (f64::from(content.0), f64::from(content.1));
        let frame = Rect::new(
            (position.0 * (content.0 + size.0) - size.0).round(),
            (position.1 * (content.1 + size.1) - size.1).round(),
            size.0.round(),
            size.1.round(),
        );
        let (left, right) = (frame.x.max(0.0), frame.right().min(content.0));
        let (top, bottom) = (frame.y.max(0.0), frame.bottom().min(content.1));
        let point = (
            left + cursor.0 * (right - left) - frame.x,
            top + cursor.1 * (bottom - top) - frame.y,
        );
        (content, f64::from(scale), frame, point)
    }
}

proptest! {
    #[test]
    fn どの位置のメディアでも拡大表示はウィンドウの内側に収まる(
        (content, scale, frame, cursor) in placed_column(),
        before in (0.0..800.0_f64, 0.0..800.0_f64),
        after in (1.0..800.0_f64, 1.0..800.0_f64),
        natural in (16.0..8000.0_f64, 16.0..8000.0_f64),
    ) {
        let view = View::new(content, scale, frame, Some(cursor));
        // 1px も見えていないカラムは対象外
        prop_assume!(view.target.is_some());
        let view = view.for_show().expect("要求元の上");
        let media = Rect::new(
            cursor.0 - before.0,
            cursor.1 - before.1,
            before.0 + after.0,
            before.1 + after.1,
        );
        let mut new = session(view, frame, media, 1);
        new.natural = natural;
        let rect = shown_rect(&mut State::default(), new, view.source_area, true);
        prop_assume!(rect.is_some());

        let pixels = to_logical_pixels(rect.expect("確認済み"), scale);

        prop_assert!(pixels.x >= 0 && pixels.y >= 0, "{:?}", pixels);
        prop_assert!(f64::from(pixels.x + pixels.width) <= content.0, "{:?}", pixels);
        prop_assert!(f64::from(pixels.y + pixels.height) <= content.1, "{:?}", pixels);
    }
}
