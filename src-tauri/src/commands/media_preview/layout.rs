//! 拡大表示の大きさと位置の計算。入力と出力はすべて物理ピクセル（デスクトップ座標）。

use crate::commands::settings::MediaPreviewMaxSize;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    pub const fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Self {
            x,
            y,
            width,
            height,
        }
    }

    pub fn right(&self) -> f64 {
        self.x + self.width
    }

    pub fn bottom(&self) -> f64 {
        self.y + self.height
    }

    pub fn contains(&self, point: (f64, f64)) -> bool {
        point.0 >= self.x && point.0 < self.right() && point.1 >= self.y && point.1 < self.bottom()
    }

    /// 四辺を `margin` だけ外へ広げた矩形。
    pub fn expanded(&self, margin: f64) -> Self {
        Self::new(
            self.x - margin,
            self.y - margin,
            self.width + margin * 2.0,
            self.height + margin * 2.0,
        )
    }

    /// 重なる部分。重ならなければ None。
    pub fn intersection(&self, other: &Self) -> Option<Self> {
        let x = self.x.max(other.x);
        let y = self.y.max(other.y);
        let width = self.right().min(other.right()) - x;
        let height = self.bottom().min(other.bottom()) - y;
        (width > 0.0 && height > 0.0).then(|| Self::new(x, y, width, height))
    }
}

#[derive(Debug, Clone, Copy)]
pub struct PlacementInput {
    /// カーソルのある画面の作業領域
    pub work_area: Rect,
    /// 元のメディア（画面内に見えている部分）
    pub media: Rect,
    pub cursor: (f64, f64),
    /// 読み込んだ画像・動画の画素数
    pub natural: (f64, f64),
    /// その画面の拡大率
    pub scale: f64,
    /// 設定で選んだ最大サイズ（作業領域の幅・高さに対する上限の割合）
    pub max_size: MediaPreviewMaxSize,
}

/// 画素数に対する拡大の上限（画面の拡大率を掛けた見た目の大きさで数える）
const MAX_NATURAL_ZOOM: f64 = 2.0;
/// 元のメディアと拡大表示の間隔（拡大率 1 のときの px）
const MEDIA_GAP: f64 = 8.0;
/// 元のメディアに重ねるときのカーソルと拡大表示の間隔（拡大率 1 のときの px）
const CURSOR_GAP: f64 = 16.0;

pub fn place_preview(input: &PlacementInput) -> Rect {
    let wanted = wanted_size(input);
    let cursor_x = input
        .cursor
        .0
        .clamp(input.work_area.x, input.work_area.right());
    let cursor_y = input
        .cursor
        .1
        .clamp(input.work_area.y, input.work_area.bottom());
    let media_gap = MEDIA_GAP * input.scale;
    // 間隔は作業領域の幅の 4 分の 1 までにして、左右どちらかに必ず置き場所が残るようにする
    let cursor_gap = (CURSOR_GAP * input.scale).min(input.work_area.width / 4.0);
    let outside = beside(
        input.work_area,
        input.media.x.min(cursor_x) - media_gap,
        input.media.right().max(cursor_x) + media_gap,
        wanted,
    );
    // 外側では元のメディアより大きくできないときは、重ねてカーソルの横に置く
    let (x, width, height) = if outside.1 * outside.2 > input.media.width * input.media.height {
        outside
    } else {
        beside(
            input.work_area,
            cursor_x - cursor_gap,
            cursor_x + cursor_gap,
            wanted,
        )
    };
    let y = (cursor_y - height / 2.0)
        .min(input.work_area.bottom() - height)
        .max(input.work_area.y);
    Rect::new(x, y, width, height)
}

/// `left_edge` より左か `right_edge` より右に置く横位置と大きさ。右に収まれば右、
/// 次に左を選び、どちらにも収まらなければ空きの広い側（同じなら右）に縮める。
fn beside(work_area: Rect, left_edge: f64, right_edge: f64, wanted: (f64, f64)) -> (f64, f64, f64) {
    let (width, height) = wanted;
    let right_room = (work_area.right() - right_edge).max(0.0);
    let left_room = (left_edge - work_area.x).max(0.0);
    if width <= right_room {
        (right_edge, width, height)
    } else if width <= left_room {
        (left_edge - width, width, height)
    } else if left_room > right_room {
        (left_edge - left_room, left_room, height * left_room / width)
    } else {
        (right_edge, right_room, height * right_room / width)
    }
}

/// 作業領域の上限に収まる、縦横比を保った希望の大きさ。
fn wanted_size(input: &PlacementInput) -> (f64, f64) {
    let (natural_width, natural_height) = input.natural;
    let ratio = input.max_size.ratio();
    let fit = (MAX_NATURAL_ZOOM * input.scale)
        .min(input.work_area.width * ratio / natural_width)
        .min(input.work_area.height * ratio / natural_height);
    (natural_width * fit, natural_height * fit)
}

/// 画面 1 枚分の情報（物理ピクセル）。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorArea {
    pub bounds: Rect,
    pub work_area: Rect,
    pub scale: f64,
}

/// `point` を含む画面の番号を返す。どれにも含まれなければ中心が最も近い画面を返す。
pub fn monitor_for_point(monitors: &[MonitorArea], point: (f64, f64)) -> Option<usize> {
    monitors
        .iter()
        .position(|monitor| monitor.bounds.contains(point))
        .or_else(|| {
            (0..monitors.len()).min_by(|&a, &b| {
                squared_distance_to_center(monitors[a].bounds, point)
                    .total_cmp(&squared_distance_to_center(monitors[b].bounds, point))
            })
        })
}

fn squared_distance_to_center(rect: Rect, point: (f64, f64)) -> f64 {
    let dx = rect.x + rect.width / 2.0 - point.0;
    let dy = rect.y + rect.height / 2.0 - point.1;
    dx * dx + dy * dy
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORK_AREA: Rect = Rect::new(0.0, 0.0, 1920.0, 1080.0);
    /// 4:3 の大きな画像。最大サイズ「大」（作業領域の 80%）に収めると 1152 x 864、
    /// 「中」（60%）は 864 x 648、「小」（40%）は 576 x 432 になる。
    const LARGE: (f64, f64) = (4000.0, 3000.0);

    fn input(media: Rect, cursor: (f64, f64), natural: (f64, f64)) -> PlacementInput {
        PlacementInput {
            work_area: WORK_AREA,
            media,
            cursor,
            natural,
            scale: 1.0,
            max_size: MediaPreviewMaxSize::Large,
        }
    }

    /// 横位置と大きさ（x, 幅, 高さ）を浮動小数の誤差を許して比べる。
    fn assert_placed(result: Rect, expected: (f64, f64, f64)) {
        let actual = (result.x, result.width, result.height);
        assert!(
            (actual.0 - expected.0).abs() < 1e-6
                && (actual.1 - expected.1).abs() < 1e-6
                && (actual.2 - expected.2).abs() < 1e-6,
            "actual={actual:?} expected={expected:?}"
        );
    }

    fn assert_within_work_area_without_cursor(result: Rect, input: &PlacementInput) {
        let work_area = input.work_area;
        let ratio = input.max_size.ratio();
        assert!(result.width <= work_area.width * ratio + 1e-6, "{result:?}");
        assert!(
            result.height <= work_area.height * ratio + 1e-6,
            "{result:?}"
        );
        assert!(result.x >= work_area.x - 1e-6, "{result:?}");
        assert!(result.y >= work_area.y - 1e-6, "{result:?}");
        assert!(result.right() <= work_area.right() + 1e-6, "{result:?}");
        assert!(result.bottom() <= work_area.bottom() + 1e-6, "{result:?}");
        assert!(!result.contains(input.cursor), "{result:?}");
    }

    #[test]
    fn 拡大表示は元のメディアの外側に選んだ最大サイズ以内で置かれる_左寄りは右の外側() {
        let input = input(Rect::new(100.0, 300.0, 300.0, 200.0), (250.0, 400.0), LARGE);

        let result = place_preview(&input);

        assert_placed(result, (408.0, 1152.0, 864.0));
        assert_within_work_area_without_cursor(result, &input);
    }

    #[test]
    fn 拡大表示は元のメディアの外側に選んだ最大サイズ以内で置かれる_右端の近くは左の外側() {
        let input = input(
            Rect::new(1550.0, 300.0, 300.0, 200.0),
            (1700.0, 400.0),
            LARGE,
        );

        let result = place_preview(&input);

        assert_placed(result, (390.0, 1152.0, 864.0));
        assert_within_work_area_without_cursor(result, &input);
    }

    #[test]
    fn 拡大表示は元のメディアの外側に選んだ最大サイズ以内で置かれる_中央は空きの広い側に縮める() {
        // 左の空きの方が広い
        let left_wider = input(
            Rect::new(860.0, 300.0, 300.0, 200.0),
            (1000.0, 400.0),
            LARGE,
        );
        let result = place_preview(&left_wider);
        assert_placed(result, (0.0, 852.0, 639.0));
        assert_within_work_area_without_cursor(result, &left_wider);

        // 右の空きの方が広い
        let right_wider = input(Rect::new(760.0, 300.0, 300.0, 200.0), (900.0, 400.0), LARGE);
        let result = place_preview(&right_wider);
        assert_placed(result, (1068.0, 852.0, 639.0));
        assert_within_work_area_without_cursor(result, &right_wider);
    }

    #[test]
    fn 拡大表示は元のメディアの外側に選んだ最大サイズ以内で置かれる_外側で大きくできなければ重ねてカーソルの横(
    ) {
        // 右に収まる小さめの画像はカーソルの右
        let fits_right = input(
            Rect::new(100.0, 100.0, 1700.0, 900.0),
            (1000.0, 500.0),
            (200.0, 150.0),
        );
        let result = place_preview(&fits_right);
        assert_placed(result, (1016.0, 400.0, 300.0));
        assert_within_work_area_without_cursor(result, &fits_right);

        // どちらにも収まらない大きな画像は空きの広い側（左）に縮める
        let large = input(
            Rect::new(100.0, 100.0, 1700.0, 900.0),
            (1000.0, 500.0),
            LARGE,
        );
        let result = place_preview(&large);
        assert_placed(result, (0.0, 984.0, 738.0));
        assert_within_work_area_without_cursor(result, &large);
    }

    #[test]
    fn 小さな画像は画素数の2倍までしか大きくならない() {
        let input = input(
            Rect::new(100.0, 300.0, 50.0, 40.0),
            (120.0, 320.0),
            (100.0, 80.0),
        );

        let result = place_preview(&input);

        assert_placed(result, (158.0, 200.0, 160.0));
    }

    #[test]
    fn 拡大率が1点5の画面では見た目の2倍と間隔も拡大率ぶん大きくなる() {
        let mut outside = input(
            Rect::new(100.0, 300.0, 50.0, 40.0),
            (120.0, 320.0),
            (100.0, 80.0),
        );
        outside.scale = 1.5;
        assert_placed(place_preview(&outside), (162.0, 300.0, 240.0));

        let mut overlapping = input(
            Rect::new(100.0, 100.0, 1700.0, 900.0),
            (1000.0, 500.0),
            (100.0, 80.0),
        );
        overlapping.scale = 1.5;
        assert_placed(place_preview(&overlapping), (1024.0, 300.0, 240.0));
    }

    #[test]
    fn 縦位置はカーソルの高さを中心にして作業領域の上下に収める() {
        for (cursor_y, expected_y) in [(500.0, 350.0), (50.0, 0.0), (1070.0, 780.0)] {
            let input = input(
                Rect::new(100.0, 300.0, 100.0, 100.0),
                (150.0, cursor_y),
                (200.0, 150.0),
            );

            let result = place_preview(&input);

            assert!(
                (result.y - expected_y).abs() < 1e-6,
                "{cursor_y} {result:?}"
            );
        }
    }

    #[test]
    fn 作業領域の外のカーソルは作業領域内へ丸めて配置する() {
        // 左端のタスクバー上のカーソル
        let mut input = input(
            Rect::new(0.0, 300.0, 40.0, 40.0),
            (10.0, 320.0),
            (200.0, 150.0),
        );
        input.work_area = Rect::new(60.0, 0.0, 1860.0, 1080.0);

        let result = place_preview(&input);

        assert_placed(result, (68.0, 400.0, 300.0));
    }

    #[test]
    fn 間隔が作業領域より大きくなる場合でもカーソルに重ならず大きさを持つ() {
        let narrow = PlacementInput {
            work_area: Rect::new(0.0, 0.0, 200.0, 200.0),
            media: Rect::new(0.0, 0.0, 200.0, 200.0),
            cursor: (100.0, 100.0),
            natural: LARGE,
            scale: 8.0,
            max_size: MediaPreviewMaxSize::Large,
        };

        let result = place_preview(&narrow);

        assert!(result.width > 0.0, "{result:?}");
        assert_within_work_area_without_cursor(result, &narrow);
    }

    #[test]
    fn 左の空きの方が広くても右に収まれば右の外側に置く() {
        let input = input(
            Rect::new(1000.0, 300.0, 100.0, 100.0),
            (1050.0, 350.0),
            (200.0, 150.0),
        );

        assert_placed(place_preview(&input), (1108.0, 400.0, 300.0));
    }

    #[test]
    fn 左側の副モニターの負の座標でもその作業領域の中に置く() {
        let input = PlacementInput {
            work_area: Rect::new(-1920.0, -200.0, 1920.0, 1080.0),
            media: Rect::new(-1800.0, 100.0, 300.0, 200.0),
            cursor: (-1650.0, 200.0),
            natural: LARGE,
            scale: 1.0,
            max_size: MediaPreviewMaxSize::Large,
        };

        let result = place_preview(&input);

        assert_placed(result, (-1492.0, 1152.0, 864.0));
        assert_within_work_area_without_cursor(result, &input);
    }

    const SIZES: [MediaPreviewMaxSize; 3] = [
        MediaPreviewMaxSize::Small,
        MediaPreviewMaxSize::Medium,
        MediaPreviewMaxSize::Large,
    ];

    fn with_max_size(mut input: PlacementInput, max_size: MediaPreviewMaxSize) -> PlacementInput {
        input.max_size = max_size;
        input
    }

    #[test]
    fn 最大サイズが小と中と大のそれぞれで幅と高さが割合以下になりカーソルに重ならない() {
        let base = input(Rect::new(100.0, 300.0, 300.0, 200.0), (250.0, 400.0), LARGE);
        for (max_size, expected) in [
            (MediaPreviewMaxSize::Small, (408.0, 576.0, 432.0)),
            (MediaPreviewMaxSize::Medium, (408.0, 864.0, 648.0)),
            (MediaPreviewMaxSize::Large, (408.0, 1152.0, 864.0)),
        ] {
            let input = with_max_size(base, max_size);

            let result = place_preview(&input);

            assert_placed(result, expected);
            assert_within_work_area_without_cursor(result, &input);
        }
    }

    #[test]
    fn 最大サイズは小より中中より大の方が大きく表示される() {
        let base = input(Rect::new(100.0, 300.0, 300.0, 200.0), (250.0, 400.0), LARGE);
        let [small, medium, large] = SIZES.map(|size| place_preview(&with_max_size(base, size)));

        assert!(small.width < medium.width && medium.width < large.width);
        assert!(small.height < medium.height && medium.height < large.height);
    }

    #[test]
    fn 画素数の2倍の上限は最大サイズによらず変わらない() {
        let small_image = input(
            Rect::new(100.0, 300.0, 50.0, 40.0),
            (120.0, 320.0),
            (100.0, 80.0),
        );
        for size in SIZES {
            assert_placed(
                place_preview(&with_max_size(small_image, size)),
                (158.0, 200.0, 160.0),
            );
        }
    }

    #[test]
    fn 拡大率が1点5の画面でも最大サイズによらず見た目の2倍が上限になる() {
        let mut scaled = input(
            Rect::new(100.0, 300.0, 50.0, 40.0),
            (120.0, 320.0),
            (100.0, 80.0),
        );
        scaled.scale = 1.5;
        for size in SIZES {
            assert_placed(
                place_preview(&with_max_size(scaled, size)),
                (162.0, 300.0, 240.0),
            );
        }
    }

    #[test]
    fn 画素数が小さい画像は最大サイズによらず下限を設けず小さいまま表示される() {
        let tiny = input(
            Rect::new(100.0, 300.0, 10.0, 10.0),
            (105.0, 305.0),
            (10.0, 8.0),
        );
        for size in SIZES {
            assert_placed(
                place_preview(&with_max_size(tiny, size)),
                (118.0, 20.0, 16.0),
            );
        }
    }

    #[test]
    fn 最大サイズが小でも元のメディアの右の外側に収まれば右に置く() {
        let small = with_max_size(
            input(Rect::new(100.0, 300.0, 300.0, 200.0), (250.0, 400.0), LARGE),
            MediaPreviewMaxSize::Small,
        );

        assert_placed(place_preview(&small), (408.0, 576.0, 432.0));
    }

    #[test]
    fn 最大サイズが小でも右に収まらず左に収まれば元のメディアの左の外側に置く() {
        let small = with_max_size(
            input(
                Rect::new(1550.0, 300.0, 300.0, 200.0),
                (1700.0, 400.0),
                LARGE,
            ),
            MediaPreviewMaxSize::Small,
        );

        let result = place_preview(&small);

        assert_placed(result, (966.0, 576.0, 432.0));
        assert_within_work_area_without_cursor(result, &small);
    }

    #[test]
    fn 最大サイズが小で両側とも収まらないときは空きの広い側に縮める() {
        // 右の空きの方が広い
        let right_wider = with_max_size(
            input(Rect::new(400.0, 300.0, 1100.0, 50.0), (900.0, 320.0), LARGE),
            MediaPreviewMaxSize::Small,
        );
        let result = place_preview(&right_wider);
        assert_placed(result, (1508.0, 412.0, 309.0));
        assert_within_work_area_without_cursor(result, &right_wider);

        // 左の空きの方が広い
        let left_wider = with_max_size(
            input(Rect::new(460.0, 300.0, 1100.0, 50.0), (900.0, 320.0), LARGE),
            MediaPreviewMaxSize::Small,
        );
        let result = place_preview(&left_wider);
        assert_placed(result, (0.0, 452.0, 339.0));
        assert_within_work_area_without_cursor(result, &left_wider);
    }

    #[test]
    fn 最大サイズが小で元のメディアが大きいときは重ねてカーソルの横に置き割合以下に収める() {
        let small = with_max_size(
            input(
                Rect::new(100.0, 100.0, 1700.0, 900.0),
                (1000.0, 500.0),
                LARGE,
            ),
            MediaPreviewMaxSize::Small,
        );

        let result = place_preview(&small);

        assert_placed(result, (1016.0, 576.0, 432.0));
        assert_within_work_area_without_cursor(result, &small);
    }

    #[test]
    fn 最大サイズが小で元のメディアが作業領域全体を覆っていても割合以下でカーソルの横に置く() {
        // 元のメディアが作業領域の全体で、カーソルが中央にある
        let small = with_max_size(
            input(
                Rect::new(0.0, 0.0, 1920.0, 1080.0),
                (960.0, 540.0),
                (4000.0, 1000.0),
            ),
            MediaPreviewMaxSize::Small,
        );

        let result = place_preview(&small);

        assert!(result.width > 0.0, "{result:?}");
        assert_within_work_area_without_cursor(result, &small);
    }

    fn monitor(x: f64) -> MonitorArea {
        let bounds = Rect::new(x, 0.0, 1920.0, 1080.0);
        MonitorArea {
            bounds,
            work_area: bounds,
            scale: 1.0,
        }
    }

    #[test]
    fn カーソルを含む画面が選ばれる() {
        let monitors = [monitor(0.0), monitor(-1920.0), monitor(1920.0)];

        assert_eq!(monitor_for_point(&monitors, (10.0, 10.0)), Some(0));
        assert_eq!(monitor_for_point(&monitors, (-1.0, 10.0)), Some(1));
        assert_eq!(monitor_for_point(&monitors, (1920.0, 10.0)), Some(2));
    }

    #[test]
    fn どの画面にも含まれない場合は中心が最も近い画面が選ばれ画面が無ければ選ばない() {
        let monitors = [monitor(0.0), monitor(1920.0)];

        assert_eq!(monitor_for_point(&monitors, (-50.0, 500.0)), Some(0));
        assert_eq!(monitor_for_point(&monitors, (3000.0, 2000.0)), Some(1));
        assert_eq!(monitor_for_point(&[], (0.0, 0.0)), None);
    }
}

#[cfg(test)]
mod properties {
    use super::*;
    use proptest::prelude::*;

    prop_compose! {
        /// 幅・高さが 200 以上の作業領域と、その中のカーソル。元のメディアの位置は問わない。
        fn placement_input()(
            origin in (-5000.0..5000.0_f64, -5000.0..5000.0_f64),
            area in (200.0..8000.0_f64, 200.0..8000.0_f64),
            cursor in (0.0..1.0_f64, 0.0..1.0_f64),
            media_offset in (-500.0..8000.0_f64, -500.0..8000.0_f64),
            media_size in (1.0..4000.0_f64, 1.0..4000.0_f64),
            natural in (1.0..20000.0_f64, 1.0..20000.0_f64),
            scale in 0.5..8.0_f64,
            max_size in max_size_strategy(),
        ) -> PlacementInput {
            PlacementInput {
                work_area: Rect::new(origin.0, origin.1, area.0, area.1),
                media: Rect::new(
                    origin.0 + media_offset.0,
                    origin.1 + media_offset.1,
                    media_size.0,
                    media_size.1,
                ),
                cursor: (origin.0 + cursor.0 * area.0, origin.1 + cursor.1 * area.1),
                natural,
                scale,
                max_size,
            }
        }
    }

    /// 選べる最大サイズ 3 種類。
    fn max_size_strategy() -> impl Strategy<Value = MediaPreviewMaxSize> {
        prop_oneof![
            Just(MediaPreviewMaxSize::Small),
            Just(MediaPreviewMaxSize::Medium),
            Just(MediaPreviewMaxSize::Large),
        ]
    }

    proptest! {
        #[test]
        fn 拡大表示は選んだ最大サイズ以内で作業領域の中に収まる(input in placement_input()) {
            let result = place_preview(&input);
            let work_area = input.work_area;
            let ratio = input.max_size.ratio();
            prop_assert!(result.width <= work_area.width * ratio + 1e-6);
            prop_assert!(result.height <= work_area.height * ratio + 1e-6);
            prop_assert!(result.x >= work_area.x - 1e-6);
            prop_assert!(result.y >= work_area.y - 1e-6);
            prop_assert!(result.right() <= work_area.right() + 1e-6);
            prop_assert!(result.bottom() <= work_area.bottom() + 1e-6);
        }

        #[test]
        fn 拡大表示はカーソルの位置に重ならない(input in placement_input()) {
            let result = place_preview(&input);
            prop_assert!(!result.contains(input.cursor), "{:?}", result);
        }

        #[test]
        fn 拡大表示は大きさを持ち画素数の見た目2倍以下で縦横比を保つ(input in placement_input()) {
            let result = place_preview(&input);
            let limit = MAX_NATURAL_ZOOM * input.scale;
            prop_assert!(result.width > 0.0 && result.height > 0.0, "{:?}", result);
            prop_assert!(result.width <= input.natural.0 * limit * (1.0 + 1e-9));
            prop_assert!(result.height <= input.natural.1 * limit * (1.0 + 1e-9));
            let expected = input.natural.0 / input.natural.1;
            let actual = result.width / result.height;
            prop_assert!(((actual - expected) / expected).abs() < 1e-6, "{} {}", actual, expected);
        }

        #[test]
        fn 最大サイズが大きいほど拡大表示の幅と高さは減らない(input in placement_input()) {
            let place = |max_size| place_preview(&PlacementInput { max_size, ..input });
            let small = place(MediaPreviewMaxSize::Small);
            let medium = place(MediaPreviewMaxSize::Medium);
            let large = place(MediaPreviewMaxSize::Large);
            prop_assert!(small.width <= medium.width + 1e-6, "{:?} {:?}", small, medium);
            prop_assert!(small.height <= medium.height + 1e-6, "{:?} {:?}", small, medium);
            prop_assert!(medium.width <= large.width + 1e-6, "{:?} {:?}", medium, large);
            prop_assert!(medium.height <= large.height + 1e-6, "{:?} {:?}", medium, large);
        }
    }
}
