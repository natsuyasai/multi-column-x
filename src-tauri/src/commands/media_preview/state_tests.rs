use super::*;

const COLUMN: &str = "column-a";
const OTHER_COLUMN: &str = "column-b";
const START: u64 = 1_000_000;
const WORK_AREA: Rect = Rect::new(0.0, 0.0, 1920.0, 1080.0);
const MEDIA: Rect = Rect::new(100.0, 300.0, 300.0, 200.0);
const ON_MEDIA: (f64, f64) = (250.0, 400.0);
const OFF_MEDIA: (f64, f64) = (900.0, 900.0);
const BOUNDS: (f64, f64, f64, f64) = (0.0, 40.0, 350.0, 900.0);
/// 要求元の画面上の範囲。元のメディアもその外側のカーソルも含む。
const SOURCE_AREA: Option<SourceArea> = Some(SourceArea {
    frame: WORK_AREA,
    visible: WORK_AREA,
});

fn session(source: &str, request_id: u64, kind: PreviewKind) -> Box<NewSession> {
    Box::new(NewSession {
        source: source.to_string(),
        request_id,
        content: PreviewContent {
            kind,
            thumbnail_url: "https://pbs.twimg.com/media/a?name=small".to_string(),
            source_url: None,
            labels: PreviewLabels {
                loading: "loading",
                load_failed: "load failed",
                play_failed: "play failed",
            },
            sound: true,
        },
        media: MEDIA,
        cursor: ON_MEDIA,
        work_area: WORK_AREA,
        scale: 1.0,
        natural: (300.0, 200.0),
        wait_started_at: START - 500,
        max_size: MediaPreviewMaxSize::Large,
        allow_inactive: false,
    })
}

/// 最大サイズを指定して表示を要求する。
fn show_with_max_size(
    state: &mut State,
    request_id: u64,
    max_size: MediaPreviewMaxSize,
) -> Vec<Effect> {
    let mut new = session(COLUMN, request_id, PreviewKind::Photo);
    new.max_size = max_size;
    state.handle(Input::Show {
        new,
        app_active: true,
        front: None,
        source_area: SOURCE_AREA,
        now: START,
    })
}

fn show(state: &mut State, source: &str, request_id: u64, kind: PreviewKind) -> Vec<Effect> {
    show_at(state, source, request_id, kind, START)
}

fn show_at(
    state: &mut State,
    source: &str,
    request_id: u64,
    kind: PreviewKind,
    now: u64,
) -> Vec<Effect> {
    state.handle(Input::Show {
        new: session(source, request_id, kind),
        app_active: true,
        front: None,
        source_area: SOURCE_AREA,
        now,
    })
}

/// 同じ要求元の次の拡大表示を要求できる程度に後の時刻。
const LATER: u64 = START + 500;

fn generation_of(effects: &[Effect]) -> u64 {
    effects
        .iter()
        .find_map(|effect| match effect {
            Effect::Render { generation } => Some(*generation),
            _ => None,
        })
        .expect("描画の指示がある")
}

fn page(state: &mut State, generation: u64, event: PageEvent) -> Vec<Effect> {
    state.handle(Input::Page { generation, event })
}

/// サムネイルが読めて表示中になった拡大表示を作る。
fn visible_preview() -> (State, u64) {
    let mut state = State::default();
    let generation = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Photo));
    page(&mut state, generation, PageEvent::Thumb((600.0, 400.0)));
    (state, generation)
}

fn tick(
    state: &mut State,
    now: u64,
    app_active: bool,
    minimized: bool,
    cursor: (f64, f64),
) -> Vec<Effect> {
    state.handle(Input::Tick {
        now,
        app_active,
        front: None,
        minimized,
        cursor: Some(cursor),
        source_area: SOURCE_AREA,
    })
}

fn bounds(state: &mut State, source: &str, bounds: (f64, f64, f64, f64)) -> Vec<Effect> {
    state.handle(Input::SourceBounds {
        source: source.to_string(),
        bounds,
    })
}

fn closed(source: &str, request_id: u64) -> Vec<Effect> {
    vec![
        Effect::Hide,
        Effect::NotifyClosed {
            source: source.to_string(),
            request_id,
        },
    ]
}

fn is_placed_and_shown(effects: &[Effect]) -> bool {
    matches!(effects, [Effect::Place(_), Effect::Show])
}

#[test]
fn 拡大表示は同時に1つだけである() {
    let (mut state, _) = visible_preview();

    let effects = show(&mut state, OTHER_COLUMN, 7, PreviewKind::Photo);

    assert_eq!(
        effects,
        vec![
            Effect::NotifyClosed {
                source: COLUMN.to_string(),
                request_id: 1
            },
            Effect::Hide,
            Effect::Render { generation: 2 },
        ]
    );
    assert!(!state.is_current(COLUMN, 1));
    assert!(state.is_current(OTHER_COLUMN, 7));
}

#[test]
fn 同じ要求元の表示要求は最小の間隔を空けないと受け付けない() {
    let (mut state, _) = visible_preview();

    let effects = show_at(&mut state, COLUMN, 2, PreviewKind::Photo, START + 299);

    // 表示中の拡大表示はそのまま
    assert!(effects.is_empty(), "{effects:?}");
    assert!(state.is_current(COLUMN, 1));
    // 拒否した要求は間隔の起点にしない
    show_at(&mut state, COLUMN, 3, PreviewKind::Photo, START + 300);
    assert!(state.is_current(COLUMN, 3));
}

#[test]
fn 隣の画像へ移って0点5秒止めた要求は拒否しない() {
    let (mut state, _) = visible_preview();
    state.handle(Input::Close {
        source: COLUMN.to_string(),
        request_id: 1,
    });

    // 隣へ移ってすぐ閉じ、0.5 秒止めてから要求する
    show_at(&mut state, COLUMN, 2, PreviewKind::Photo, START + 500);

    assert!(state.is_current(COLUMN, 2));
}

#[test]
fn 表示要求の間隔は要求元ごとに数え時計が戻っても拒否し続けない() {
    let (mut state, _) = visible_preview();

    show_at(&mut state, OTHER_COLUMN, 2, PreviewKind::Photo, START + 1);
    assert!(state.is_current(OTHER_COLUMN, 2));

    show_at(&mut state, COLUMN, 3, PreviewKind::Photo, START - 60_000);
    assert!(state.is_current(COLUMN, 3));
}

#[test]
fn アプリが非アクティブの間は拡大表示を出さない() {
    let mut state = State::default();

    let effects = state.handle(Input::Show {
        new: session(COLUMN, 1, PreviewKind::Photo),
        app_active: false,
        front: None,
        source_area: SOURCE_AREA,
        now: START,
    });

    assert!(effects.is_empty());
    assert!(!state.has_session());
}

#[test]
fn アプリが非アクティブになると拡大表示が閉じる() {
    let (mut state, _) = visible_preview();

    // 一度だけの揺れでは閉じない
    assert!(tick(&mut state, START + 100, false, false, ON_MEDIA).is_empty());
    assert!(tick(&mut state, START + 200, true, false, ON_MEDIA).is_empty());
    assert!(tick(&mut state, START + 300, false, false, ON_MEDIA).is_empty());
    let effects = tick(&mut state, START + 400, false, false, ON_MEDIA);

    assert_eq!(effects, closed(COLUMN, 1));
    assert!(!state.has_session());
}

#[test]
fn アプリを最小化すると拡大表示が閉じる() {
    let (mut state, _) = visible_preview();

    let effects = tick(&mut state, START + 100, true, true, ON_MEDIA);

    assert_eq!(effects, closed(COLUMN, 1));
}

#[test]
fn 元のメディアからカーソルが離れ続けると拡大表示が閉じる() {
    let (mut state, _) = visible_preview();
    // 元のメディアのすぐ外（余白の内側）は乗っていると扱う
    let in_margin = (MEDIA.x - 7.0, 400.0);
    let outside_margin = (MEDIA.x - 9.0, 400.0);

    assert!(tick(&mut state, START + 100, true, false, in_margin).is_empty());
    assert!(tick(&mut state, START + 200, true, false, in_margin).is_empty());
    assert!(tick(&mut state, START + 300, true, false, outside_margin).is_empty());
    assert!(tick(&mut state, START + 400, true, false, ON_MEDIA).is_empty());
    assert!(tick(&mut state, START + 500, true, false, OFF_MEDIA).is_empty());
    let effects = tick(&mut state, START + 600, true, false, OFF_MEDIA);

    assert_eq!(effects, closed(COLUMN, 1));
}

/// 画面内の `area` を要求元の範囲として表示を要求する。
fn show_in(state: &mut State, media: Rect, area: Option<SourceArea>) -> Vec<Effect> {
    let mut new = session(COLUMN, 1, PreviewKind::Photo);
    new.media = media;
    state.handle(Input::Show {
        new,
        app_active: true,
        front: None,
        source_area: area,
        now: START,
    })
}

fn tick_in(state: &mut State, now: u64, area: Option<SourceArea>) -> Vec<Effect> {
    state.handle(Input::Tick {
        now,
        app_active: true,
        front: None,
        minimized: false,
        cursor: Some(ON_MEDIA),
        source_area: area,
    })
}

fn window_area(x: f64, y: f64, width: f64, height: f64) -> Option<SourceArea> {
    Some(SourceArea::of_window(Rect::new(x, y, width, height)))
}

#[test]
fn カーソルが要求元の範囲に無い要求では拡大表示を出さない() {
    for area in [
        None,
        // 別のカラムの位置にある要求元
        window_area(600.0, 40.0, 350.0, 900.0),
        // 端の許容を超えて外
        window_area(ON_MEDIA.0 + 5.0, 40.0, 350.0, 900.0),
    ] {
        let mut state = State::default();

        let effects = show_in(&mut state, MEDIA, area);

        assert!(effects.is_empty(), "{area:?} {effects:?}");
        assert!(!state.has_session(), "{area:?}");
    }
}

#[test]
fn カーソルが要求元の端の丸め誤差の範囲にある要求は受け付ける() {
    let mut state = State::default();

    show_in(
        &mut state,
        MEDIA,
        window_area(ON_MEDIA.0 + 3.0, 40.0, 350.0, 900.0),
    );

    assert!(state.is_current(COLUMN, 1));
}

#[test]
fn 元のメディアの矩形は要求元の大きさに切り詰める() {
    let mut state = State::default();

    show_in(
        &mut state,
        Rect::new(-9000.0, -9000.0, 20000.0, 20000.0),
        window_area(0.0, 40.0, 350.0, 900.0),
    );

    let session = state.session.as_ref().expect("受け付ける");
    assert_eq!(session.request.media, Rect::new(0.0, 40.0, 350.0, 900.0));
}

#[test]
fn 表示中にカーソルが要求元の範囲に無い状態が続くと拡大表示が閉じる() {
    // カーソルは元のメディアの申告の矩形の上のまま
    for area in [None, window_area(600.0, 40.0, 350.0, 900.0)] {
        let (mut state, _) = visible_preview();

        // 一度だけの揺れでは閉じない
        assert!(
            tick_in(&mut state, START + 100, area).is_empty(),
            "{area:?}"
        );
        assert!(tick_in(&mut state, START + 200, SOURCE_AREA).is_empty());
        assert!(
            tick_in(&mut state, START + 300, area).is_empty(),
            "{area:?}"
        );

        let effects = tick_in(&mut state, START + 400, area);

        assert_eq!(effects, closed(COLUMN, 1), "{area:?}");
    }
}

#[test]
fn 元のカラムが応答しなくなると拡大表示が閉じる() {
    let (mut state, _) = visible_preview();
    state.handle(Input::Keep {
        source: COLUMN.to_string(),
        request_id: 1,
        now: START + 1500,
    });
    // 別の要求の生存通知は数えない
    state.handle(Input::Keep {
        source: COLUMN.to_string(),
        request_id: 2,
        now: START + 3000,
    });
    state.handle(Input::Keep {
        source: OTHER_COLUMN.to_string(),
        request_id: 1,
        now: START + 3000,
    });

    assert!(tick(&mut state, START + 3500, true, false, ON_MEDIA).is_empty());
    let effects = tick(&mut state, START + 3501, true, false, ON_MEDIA);

    assert_eq!(effects, closed(COLUMN, 1));
}

#[test]
fn 元のカラムが削除されると拡大表示が閉じる() {
    let (mut state, _) = visible_preview();
    let gone = |source: &str| Input::SourceGone {
        source: source.to_string(),
    };

    assert!(state.handle(gone(OTHER_COLUMN)).is_empty());
    assert_eq!(state.handle(gone(COLUMN)), closed(COLUMN, 1));
}

#[test]
fn 元のカラムが読み込み直されると拡大表示が閉じる() {
    let (mut state, _) = visible_preview();

    // PC の再読み込みはカラムの作り直し（削除の通知のあとに配置の通知が届く）
    let effects = state.handle(Input::SourceGone {
        source: COLUMN.to_string(),
    });

    assert_eq!(effects, closed(COLUMN, 1));
    assert!(bounds(&mut state, COLUMN, BOUNDS).is_empty());
}

/// 閉じる要求・表示・配置の記録を残した状態にする。
fn record_source(state: &mut State, source: &str) {
    bounds(state, source, BOUNDS);
    show(state, source, 1, PreviewKind::Photo);
    state.handle(Input::Close {
        source: source.to_string(),
        request_id: 9,
    });
}

#[test]
fn 要求元が無くなるとその要求元の記録を残さない() {
    let mut state = State::default();
    record_source(&mut state, COLUMN);
    record_source(&mut state, OTHER_COLUMN);

    state.handle(Input::SourceGone {
        source: COLUMN.to_string(),
    });

    let recorded = |source: &str| {
        [
            state.cancelled.contains_key(source),
            state.shown_at.contains_key(source),
            state.bounds.contains_key(source),
        ]
    };
    assert_eq!(recorded(COLUMN), [false; 3]);
    assert_eq!(recorded(OTHER_COLUMN), [true; 3]);
}

#[test]
fn 作り直したカラムの最初の要求は受け付けその後の配置の変化で閉じる() {
    let mut state = State::default();
    record_source(&mut state, COLUMN);

    // 作り直しは、削除の通知のあとに配置の通知が届く
    state.handle(Input::SourceGone {
        source: COLUMN.to_string(),
    });
    bounds(&mut state, COLUMN, BOUNDS);
    show_at(&mut state, COLUMN, 2, PreviewKind::Photo, START + 1);

    assert!(state.is_current(COLUMN, 2));
    let moved = (BOUNDS.0 + 10.0, BOUNDS.1, BOUNDS.2, BOUNDS.3);
    assert_eq!(bounds(&mut state, COLUMN, moved), closed(COLUMN, 2));
}

#[test]
fn 元のカラムの位置や大きさが変わると拡大表示が閉じる() {
    for changed in [
        (BOUNDS.0 + 1.0, BOUNDS.1, BOUNDS.2, BOUNDS.3),
        (BOUNDS.0, BOUNDS.1 + 1.0, BOUNDS.2, BOUNDS.3),
        (BOUNDS.0, BOUNDS.1, BOUNDS.2 + 1.0, BOUNDS.3),
        (BOUNDS.0, BOUNDS.1, BOUNDS.2, BOUNDS.3 - 1.0),
    ] {
        let mut state = State::default();
        bounds(&mut state, COLUMN, BOUNDS);
        show(&mut state, COLUMN, 1, PreviewKind::Photo);

        // 別のカラムの変化では閉じない
        bounds(&mut state, OTHER_COLUMN, BOUNDS);
        assert!(bounds(&mut state, OTHER_COLUMN, changed).is_empty());

        assert_eq!(bounds(&mut state, COLUMN, changed), closed(COLUMN, 1));
    }
}

#[test]
fn アプリのダイアログが開くと拡大表示が閉じる() {
    let mut state = State::default();
    bounds(&mut state, COLUMN, BOUNDS);
    let generation = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Photo));
    page(&mut state, generation, PageEvent::Thumb((600.0, 400.0)));

    // ダイアログの表示中は全カラムが画面外へ移される
    let effects = bounds(&mut state, COLUMN, (-10000.0, BOUNDS.1, BOUNDS.2, BOUNDS.3));

    assert_eq!(effects, closed(COLUMN, 1));
}

#[test]
fn 元のポップアップやメインウィンドウが動くと拡大表示が閉じる() {
    let mut state = State::default();
    show(&mut state, "popup-a", 1, PreviewKind::Photo);
    let moved = |source: &str| Input::SourceWindowChanged {
        source: source.to_string(),
    };
    assert!(state.handle(moved("popup-b")).is_empty());
    assert_eq!(state.handle(moved("popup-a")), closed("popup-a", 1));

    show_at(&mut state, "popup-a", 2, PreviewKind::Photo, LATER);
    assert_eq!(state.handle(Input::MainWindowChanged), closed("popup-a", 2));
    assert!(state.handle(Input::MainWindowChanged).is_empty());
}

#[test]
fn 閉じる要求は要求元と番号が一致する拡大表示だけを閉じる() {
    let (mut state, _) = visible_preview();
    let close = |source: &str, request_id: u64| Input::Close {
        source: source.to_string(),
        request_id,
    };

    assert!(state.handle(close(OTHER_COLUMN, 1)).is_empty());
    assert!(state.handle(close(COLUMN, 0)).is_empty());
    assert_eq!(state.handle(close(COLUMN, 1)), closed(COLUMN, 1));
}

#[test]
fn 表示はサムネイルか高解像度か再生が読めた時点で始まる() {
    for event in [
        PageEvent::Thumb((600.0, 400.0)),
        PageEvent::Full((2000.0, 1000.0)),
        PageEvent::Playing((1280.0, 720.0)),
    ] {
        let mut state = State::default();
        let generation = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Photo));
        // 時間が経つだけでは表示しない
        assert!(tick(&mut state, START + 1000, true, false, ON_MEDIA).is_empty());

        let effects = page(&mut state, generation, event);

        assert!(is_placed_and_shown(&effects), "{event:?} {effects:?}");
    }
}

#[test]
fn 高解像度が読めたら配置し直しその後のサムネイルでは大きさを戻さない() {
    let (mut state, generation) = visible_preview();

    let full = page(&mut state, generation, PageEvent::Full((2000.0, 1000.0)));
    assert!(matches!(full[..], [Effect::Place(rect)] if rect.width > 1200.0));

    assert!(page(&mut state, generation, PageEvent::Thumb((600.0, 400.0))).is_empty());
}

#[test]
fn 要求の最大サイズに応じて配置の幅と高さが作業領域の割合以下になる() {
    for (max_size, ratio) in [
        (MediaPreviewMaxSize::Small, 0.4),
        (MediaPreviewMaxSize::Medium, 0.6),
        (MediaPreviewMaxSize::Large, 0.8),
    ] {
        let mut state = State::default();
        let generation = generation_of(&show_with_max_size(&mut state, 1, max_size));

        let effects = page(&mut state, generation, PageEvent::Full((4000.0, 3000.0)));

        let [Effect::Place(rect), Effect::Show] = effects[..] else {
            panic!("{effects:?}");
        };
        assert!(rect.width <= WORK_AREA.width * ratio + 1e-6, "{rect:?}");
        assert!(rect.height <= WORK_AREA.height * ratio + 1e-6, "{rect:?}");
        // 割合ちょうどまで大きくなる（4:3 の画像は高さ側の上限で決まる）
        assert!(
            (rect.height - WORK_AREA.height * ratio).abs() < 1e-6,
            "{max_size:?} {rect:?}"
        );
    }
}

#[test]
fn 最大サイズが小の表示中に高解像度の画素数で再配置されても同じ割合で配置される() {
    let mut state = State::default();
    let generation = generation_of(&show_with_max_size(
        &mut state,
        1,
        MediaPreviewMaxSize::Small,
    ));
    page(&mut state, generation, PageEvent::Thumb((600.0, 400.0)));

    let full = page(&mut state, generation, PageEvent::Full((2000.0, 1000.0)));
    let playing = page(&mut state, generation, PageEvent::Playing((4000.0, 3000.0)));

    for effects in [full, playing] {
        let [Effect::Place(rect)] = effects[..] else {
            panic!("{effects:?}");
        };
        assert!(rect.width <= WORK_AREA.width * 0.4 + 1e-6, "{rect:?}");
        assert!(rect.height <= WORK_AREA.height * 0.4 + 1e-6, "{rect:?}");
    }
}

#[test]
fn 読み込めた画素数が0の通知では直前の画素数で配置する() {
    let mut state = State::default();
    let generation = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Photo));

    let effects = page(&mut state, generation, PageEvent::Thumb((0.0, 0.0)));

    // 要求の画素数 300x200 の 2 倍
    assert!(matches!(effects[0], Effect::Place(rect) if rect.width == 600.0));
}

#[test]
fn サムネイルも表示できない場合は拡大表示が閉じる() {
    for (first, second) in [
        (PageEvent::ThumbError, PageEvent::FullError),
        (PageEvent::FullError, PageEvent::ThumbError),
        (PageEvent::ThumbError, PageEvent::PlayError),
        (PageEvent::PlayError, PageEvent::ThumbError),
    ] {
        let mut state = State::default();
        let generation = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Photo));

        assert!(page(&mut state, generation, first).is_empty(), "{first:?}");
        let effects = page(&mut state, generation, second);

        assert_eq!(effects, closed(COLUMN, 1), "{first:?} {second:?}");
    }
}

#[test]
fn サムネイルが読めた後の高解像度の失敗では表示を保つ() {
    let (mut state, generation) = visible_preview();

    assert!(page(&mut state, generation, PageEvent::FullError).is_empty());
    assert!(state.has_session());
}

#[test]
fn サムネイルが失敗しても高解像度が読めれば表示する() {
    let mut state = State::default();
    let generation = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Photo));

    assert!(page(&mut state, generation, PageEvent::ThumbError).is_empty());
    let effects = page(&mut state, generation, PageEvent::Full((2000.0, 1000.0)));

    assert!(is_placed_and_shown(&effects), "{effects:?}");
}

fn playing_notifications(kind: PreviewKind) -> usize {
    let mut state = State::default();
    let generation = generation_of(&show(&mut state, COLUMN, 1, kind));
    let playing = PageEvent::Playing((1280.0, 720.0));
    [
        page(&mut state, generation, playing),
        page(&mut state, generation, playing),
    ]
    .concat()
    .iter()
    .filter(|effect| {
        **effect
            == Effect::NotifyPlaying {
                source: COLUMN.to_string(),
                request_id: 1,
            }
    })
    .count()
}

#[test]
fn 拡大表示の動画の再生開始は要求元へ一度だけ知らせる() {
    assert_eq!(playing_notifications(PreviewKind::Video), 1);
}

#[test]
fn gifの拡大表示ではカラムの音ありの動画は止まらない() {
    // GIF は無音なので、カラムの動画を止める合図（再生開始の通知）を出さない
    assert_eq!(playing_notifications(PreviewKind::Gif), 0);
}

#[test]
fn 閉じる要求が表示要求より先に届いた場合は拡大表示を出さない() {
    let mut state = State::default();
    state.handle(Input::Close {
        source: COLUMN.to_string(),
        request_id: 5,
    });
    // 古い番号の閉じる要求で取り消しの範囲は戻らない
    state.handle(Input::Close {
        source: COLUMN.to_string(),
        request_id: 3,
    });

    assert!(show(&mut state, COLUMN, 5, PreviewKind::Photo).is_empty());
    assert!(show(&mut state, COLUMN, 4, PreviewKind::Photo).is_empty());
    assert!(!show(&mut state, OTHER_COLUMN, 4, PreviewKind::Photo).is_empty());
    assert!(!show(&mut state, COLUMN, 6, PreviewKind::Photo).is_empty());
}

#[test]
fn 同じ位置と大きさの再送では拡大表示を閉じない() {
    let mut state = State::default();
    bounds(&mut state, COLUMN, BOUNDS);
    show(&mut state, COLUMN, 1, PreviewKind::Photo);

    let nearly_same = (BOUNDS.0 + 0.4, BOUNDS.1 - 0.4, BOUNDS.2, BOUNDS.3);
    assert!(bounds(&mut state, COLUMN, BOUNDS).is_empty());
    assert!(bounds(&mut state, COLUMN, nearly_same).is_empty());
    assert!(state.has_session());
}

#[test]
fn 直前の位置が分からない場合は保存だけして閉じない() {
    let mut state = State::default();
    show(&mut state, COLUMN, 1, PreviewKind::Photo);

    assert!(bounds(&mut state, COLUMN, BOUNDS).is_empty());
    let moved = (BOUNDS.0 + 10.0, BOUNDS.1, BOUNDS.2, BOUNDS.3);
    assert_eq!(bounds(&mut state, COLUMN, moved), closed(COLUMN, 1));
}

#[test]
fn 同じ通知を重ねて受けても二重に処理しない() {
    for event in [
        PageEvent::Thumb((600.0, 400.0)),
        PageEvent::Full((2000.0, 1000.0)),
        PageEvent::Playing((1280.0, 720.0)),
    ] {
        let mut state = State::default();
        let generation = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Video));
        assert!(!page(&mut state, generation, event).is_empty(), "{event:?}");

        let repeated = page(&mut state, generation, event);

        assert!(repeated.is_empty(), "{event:?} {repeated:?}");
    }
}

#[test]
fn 次の拡大表示では同じ種類の通知を改めて処理する() {
    let (mut state, _) = visible_preview();
    let next = show_at(&mut state, COLUMN, 2, PreviewKind::Photo, LATER);
    let generation = generation_of(&next);

    let effects = page(&mut state, generation, PageEvent::Thumb((600.0, 400.0)));

    assert!(is_placed_and_shown(&effects), "{effects:?}");
}

#[test]
fn 前の拡大表示の通知は無視する() {
    let mut state = State::default();
    let old = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Photo));
    show_at(&mut state, COLUMN, 2, PreviewKind::Photo, LATER);

    for event in [
        PageEvent::Thumb((600.0, 400.0)),
        PageEvent::Full((600.0, 400.0)),
        PageEvent::ThumbError,
        PageEvent::FullError,
    ] {
        assert!(page(&mut state, old, event).is_empty(), "{event:?}");
    }
    assert!(state.is_current(COLUMN, 2));
}

#[test]
fn ページの準備ができた通知では表示中の内容の描画を指示し直す() {
    let mut state = State::default();
    assert!(page(&mut state, 0, PageEvent::Ready).is_empty());
    let generation = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Photo));

    let effects = page(&mut state, 0, PageEvent::Ready);

    assert_eq!(effects, vec![Effect::Render { generation }]);
    assert!(state.content(generation).is_some());
    assert!(state.content(generation + 1).is_none());
}

#[test]
fn 配置し直した矩形が現在のカーソルに重なる場合は現在の位置で計算し直す() {
    let mut state = State::default();
    let mut request = session(COLUMN, 1, PreviewKind::Photo);
    // 外側に置けないほど大きい元のメディア。拡大表示はカーソルの横に重ねて置かれる
    request.media = Rect::new(100.0, 100.0, 1700.0, 900.0);
    request.cursor = (1000.0, 500.0);
    request.natural = (50.0, 40.0);
    let generation = generation_of(&state.handle(Input::Show {
        new: request,
        app_active: true,
        front: None,
        source_area: SOURCE_AREA,
        now: START,
    }));
    page(&mut state, generation, PageEvent::Thumb((50.0, 40.0)));
    let current = (1100.0, 500.0);
    tick(&mut state, START + 100, true, false, current);

    let effects = page(&mut state, generation, PageEvent::Full((200.0, 150.0)));

    let [Effect::Place(rect)] = effects[..] else {
        panic!("配置し直す: {effects:?}");
    };
    assert_eq!(rect.x, current.0 + 16.0);
}

fn show_with_front(state: &mut State, front: Option<&str>) {
    state.handle(Input::Show {
        new: session(COLUMN, 1, PreviewKind::Photo),
        app_active: true,
        front: front.map(str::to_string),
        source_area: SOURCE_AREA,
        now: START,
    });
}

fn tick_with_front(state: &mut State, now: u64, front: Option<&str>) -> Vec<Effect> {
    state.handle(Input::Tick {
        now,
        app_active: true,
        front: front.map(str::to_string),
        minimized: false,
        cursor: Some(ON_MEDIA),
        source_area: SOURCE_AREA,
    })
}

#[test]
fn アプリの別のウィンドウが前面に出ると拡大表示が閉じる() {
    let mut state = State::default();
    show_with_front(&mut state, Some("main"));

    assert!(tick_with_front(&mut state, START + 100, Some("main")).is_empty());
    // 前面が分からない間は閉じない
    assert!(tick_with_front(&mut state, START + 200, None).is_empty());
    let effects = tick_with_front(&mut state, START + 300, Some("compose-a"));

    assert_eq!(effects, closed(COLUMN, 1));
}

#[test]
fn 表示開始時の前面が分からない場合は最初に分かったウィンドウを基準にする() {
    let mut state = State::default();
    show_with_front(&mut state, None);

    assert!(tick_with_front(&mut state, START + 100, Some("popup-a")).is_empty());
    assert!(tick_with_front(&mut state, START + 200, Some("popup-a")).is_empty());
    let effects = tick_with_front(&mut state, START + 300, Some("main"));

    assert_eq!(effects, closed(COLUMN, 1));
}

#[test]
fn アプリが非アクティブの間の前面ウィンドウでは直ちに閉じない() {
    let mut state = State::default();
    show_with_front(&mut state, Some("main"));

    let effects = state.handle(Input::Tick {
        now: START + 100,
        app_active: false,
        front: Some("another-app".to_string()),
        minimized: false,
        cursor: Some(ON_MEDIA),
        source_area: SOURCE_AREA,
    });

    // 非アクティブは 2 回続いたら閉じる。1 回だけの揺れは許す
    assert!(effects.is_empty());
}

#[test]
fn カラムとメインの間の移り変わりでは拡大表示を閉じない() {
    let mut state = State::default();
    // Linux のカラムは独立したウィンドウだが、メイン画面の一部として扱う
    show_with_front(&mut state, front_group("column-a"));

    assert!(tick_with_front(&mut state, START + 100, front_group("main")).is_empty());
    assert!(tick_with_front(&mut state, START + 200, front_group("column-b")).is_empty());
    assert_eq!(front_group("popup-a"), Some("popup-a"));
    assert_eq!(front_group("compose-a"), Some("compose-a"));
    assert_eq!(front_group("media-preview"), None);
}

fn activity(state: &mut State, active: bool, now: u64) {
    state.handle(Input::Activity { active, now });
}

/// 指定した時刻に待ち始めた表示要求を送り、受け付けられたかを返す。
fn accepts_wait_started_at(state: &mut State, request_id: u64, wait_started_at: u64) -> bool {
    let mut request = session(COLUMN, request_id, PreviewKind::Photo);
    request.wait_started_at = wait_started_at;
    state.handle(Input::Show {
        new: request,
        app_active: true,
        front: None,
        source_area: SOURCE_AREA,
        now: wait_started_at + 500,
    });
    state.is_current(COLUMN, request_id)
}

#[test]
fn 非アクティブ中にカーソルを止め0点5秒たつ前にアクティブにしても拡大表示は出ない() {
    let mut state = State::default();
    activity(&mut state, false, START);
    // 非アクティブ中の START + 100 にカーソルを止め、START + 300 にキー操作でアクティブにする
    activity(&mut state, true, START + 300);

    assert!(!accepts_wait_started_at(&mut state, 1, START + 100));
    assert!(!accepts_wait_started_at(&mut state, 2, START + 300));
    // アクティブになった後に待ち始めた（カーソルを動かし直した）要求は受け付ける
    assert!(accepts_wait_started_at(&mut state, 3, START + 301));
}

#[test]
fn アクティブになった通知を取り逃しても非アクティブ中に始めた待ちでは出さない() {
    let mut state = State::default();
    activity(&mut state, false, START);

    assert!(!accepts_wait_started_at(&mut state, 1, START + 100));
    assert!(accepts_wait_started_at(&mut state, 2, START + 700));
}

#[test]
fn 表示要求や監視で非アクティブを観測した後も待ち始めがアクティブ化より後の要求だけを受け付ける() {
    // 非アクティブを理由に拒否した要求
    let mut rejected = State::default();
    rejected.handle(Input::Show {
        new: session(COLUMN, 1, PreviewKind::Photo),
        app_active: false,
        front: None,
        source_area: SOURCE_AREA,
        now: START,
    });
    activity(&mut rejected, true, START + 200);
    assert!(!accepts_wait_started_at(&mut rejected, 2, START + 100));

    // 表示中の監視
    let (mut ticked, _) = visible_preview();
    tick(&mut ticked, START + 100, false, false, ON_MEDIA);
    tick(&mut ticked, START + 200, false, false, ON_MEDIA);
    activity(&mut ticked, true, START + 400);
    assert!(!accepts_wait_started_at(&mut ticked, 2, START + 300));
}

#[test]
fn アクティブのままのフォーカス移動では待ち中の要求を拒否しない() {
    let mut state = State::default();
    activity(&mut state, true, START + 300);
    activity(&mut state, true, START + 400);

    assert!(accepts_wait_started_at(&mut state, 1, START + 100));
}

#[test]
fn 非アクティブを観測している間だけアクティブになったかを確かめ直す() {
    let mut state = State::default();
    assert!(!state.awaits_activation());

    activity(&mut state, false, START);
    assert!(state.awaits_activation());
    activity(&mut state, false, START + 250);
    assert!(state.awaits_activation());

    activity(&mut state, true, START + 500);
    assert!(!state.awaits_activation());
}

#[test]
fn 拡大表示が無くても非アクティブを理由に拒否した後は確かめ直す() {
    let mut state = State::default();

    state.handle(Input::Show {
        new: session(COLUMN, 1, PreviewKind::Photo),
        app_active: false,
        front: None,
        source_area: SOURCE_AREA,
        now: START,
    });

    assert!(!state.has_session());
    assert!(state.awaits_activation());
}

#[test]
fn 確かめ直しでアクティブを観測すればその後に待ち始めた最初の要求を受け付ける() {
    let mut state = State::default();
    activity(&mut state, false, START);
    // アクティブになった通知は届かず、確かめ直しが START + 250 に観測する
    activity(&mut state, true, START + 250);

    assert!(accepts_wait_started_at(&mut state, 1, START + 251));
}

#[test]
fn 表示できなかった拡大表示は通知せずに捨てる() {
    let (mut state, _) = visible_preview();
    assert_eq!(state.source(), Some(COLUMN));

    state.discard();

    assert!(!state.has_session());
    assert_eq!(state.source(), None);
}

/// 非アクティブでも拡大表示する設定で表示を要求する。
fn show_allowing_inactive(state: &mut State, app_active: bool, now: u64) -> Vec<Effect> {
    let mut new = session(COLUMN, 1, PreviewKind::Photo);
    new.allow_inactive = true;
    state.handle(Input::Show {
        new,
        app_active,
        front: None,
        source_area: SOURCE_AREA,
        now,
    })
}

/// 非アクティブでも拡大表示する設定で、サムネイルが読めて表示中になった拡大表示を作る。
fn visible_preview_allowing_inactive() -> State {
    let mut state = State::default();
    let generation = generation_of(&show_allowing_inactive(&mut state, true, START));
    page(&mut state, generation, PageEvent::Thumb((600.0, 400.0)));
    state
}

#[test]
fn 既定の設定では非アクティブの表示要求を受け付けない() {
    let mut state = State::default();

    let effects = state.handle(Input::Show {
        new: session(COLUMN, 1, PreviewKind::Photo),
        app_active: false,
        front: None,
        source_area: SOURCE_AREA,
        now: START,
    });

    assert!(effects.is_empty());
    assert!(!state.has_session());
}

#[test]
fn 非アクティブでも拡大表示する設定なら非アクティブの表示要求を受け付ける() {
    let mut state = State::default();

    let effects = show_allowing_inactive(&mut state, false, START);

    assert!(!effects.is_empty());
    assert!(state.is_current(COLUMN, 1));
}

#[test]
fn 非アクティブでも拡大表示する設定なら非アクティブ中に数え始めた待ちの要求も受け付ける() {
    let mut state = State::default();
    activity(&mut state, false, START);
    // 非アクティブ中の START + 100 から待ち始め、START + 300 にアクティブになった後に要求が届く
    activity(&mut state, true, START + 300);
    let mut new = session(COLUMN, 1, PreviewKind::Photo);
    new.wait_started_at = START + 100;
    new.allow_inactive = true;

    state.handle(Input::Show {
        new,
        app_active: true,
        front: None,
        source_area: SOURCE_AREA,
        now: START + 600,
    });

    assert!(state.is_current(COLUMN, 1));
}

#[test]
fn 非アクティブでも拡大表示する設定なら表示中に非アクティブが続いても閉じない() {
    let mut state = visible_preview_allowing_inactive();

    for step in 1..=5 {
        let effects = tick(&mut state, START + 100 * step, false, false, ON_MEDIA);
        assert!(effects.is_empty(), "{step} 回目");
    }

    assert!(state.is_current(COLUMN, 1));
}

#[test]
fn 設定がoffなら表示中に非アクティブが2回続くと閉じる() {
    let (mut state, _) = visible_preview();

    assert!(tick(&mut state, START + 100, false, false, ON_MEDIA).is_empty());
    let effects = tick(&mut state, START + 200, false, false, ON_MEDIA);

    assert_eq!(effects, closed(COLUMN, 1));
}

#[test]
fn 非アクティブでも拡大表示する設定でも最小化されたら閉じる() {
    let mut state = visible_preview_allowing_inactive();

    let effects = tick(&mut state, START + 100, false, true, ON_MEDIA);

    assert_eq!(effects, closed(COLUMN, 1));
}

#[test]
fn 非アクティブでも拡大表示する設定でもカーソルが範囲外の状態が2回続くと閉じる() {
    let mut state = visible_preview_allowing_inactive();

    assert!(tick(&mut state, START + 100, false, false, OFF_MEDIA).is_empty());
    let effects = tick(&mut state, START + 200, false, false, OFF_MEDIA);

    assert_eq!(effects, closed(COLUMN, 1));
}

#[test]
fn 拡大表示の内容には受け付けた時点の音の設定が保たれ再描画の指示でも変わらない() {
    let mut state = State::default();
    let mut new = session(COLUMN, 1, PreviewKind::Video);
    new.content.sound = false;
    let effects = state.handle(Input::Show {
        new,
        app_active: true,
        front: None,
        source_area: SOURCE_AREA,
        now: START,
    });
    let generation = generation_of(&effects);

    assert_eq!(state.content(generation).map(|c| c.sound), Some(false));
    let _ = page(&mut state, generation, PageEvent::Thumb((600.0, 400.0)));
    assert_eq!(state.content(generation).map(|c| c.sound), Some(false));
}

#[test]
fn 次に出す拡大表示は新しい音の設定を使い表示中の音は変わらない() {
    let mut state = State::default();
    let first = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Video));
    assert_eq!(state.content(first).map(|c| c.sound), Some(true));

    // 設定が OFF に変わったあとの要求
    let mut next = session(COLUMN, 2, PreviewKind::Video);
    next.content.sound = false;
    let effects = state.handle(Input::Show {
        new: next,
        app_active: true,
        front: None,
        source_area: SOURCE_AREA,
        now: LATER,
    });
    let second = generation_of(&effects);

    assert_eq!(state.content(second).map(|c| c.sound), Some(false));
}

#[test]
fn 音なしの動画でも再生開始は要求元へ一度だけ知らせる() {
    let mut state = State::default();
    let mut new = session(COLUMN, 1, PreviewKind::Video);
    new.content.sound = false;
    let generation = generation_of(&state.handle(Input::Show {
        new,
        app_active: true,
        front: None,
        source_area: SOURCE_AREA,
        now: START,
    }));
    let playing = PageEvent::Playing((1280.0, 720.0));

    let notifications = [
        page(&mut state, generation, playing),
        page(&mut state, generation, playing),
    ]
    .concat()
    .iter()
    .filter(|effect| {
        **effect
            == Effect::NotifyPlaying {
                source: COLUMN.to_string(),
                request_id: 1,
            }
    })
    .count();

    assert_eq!(notifications, 1);
}

#[test]
fn 拡大ページのウィンドウを破棄したら要求元に閉じたことを知らせる() {
    let mut state = State::default();
    show(&mut state, COLUMN, 1, PreviewKind::Photo);

    assert_eq!(
        state.handle(Input::PageGone),
        vec![
            Effect::Hide,
            Effect::NotifyClosed {
                source: COLUMN.to_string(),
                request_id: 1
            }
        ]
    );
    assert!(!state.has_session());
    assert_eq!(state.handle(Input::PageGone), vec![]);
}

#[test]
fn 描画の指示を受け取った通知だけでは表示しない() {
    let mut state = State::default();
    let generation = generation_of(&show(&mut state, COLUMN, 1, PreviewKind::Photo));

    assert_eq!(page(&mut state, generation, PageEvent::Received), vec![]);
    assert!(state.has_session());
}

#[test]
fn 表示できなかった後も次の要求では描画からやり直して表示する() {
    let (mut state, _) = visible_preview();
    // 表示先の作成や操作に失敗すると、要求元へは生存通知の結果（false）で知らせる
    state.discard();
    assert!(!state.is_current(COLUMN, 1));

    let next = show_at(&mut state, COLUMN, 2, PreviewKind::Photo, LATER);
    let generation = generation_of(&next);
    let effects = page(&mut state, generation, PageEvent::Thumb((600.0, 400.0)));

    assert!(is_placed_and_shown(&effects), "{effects:?}");
}
