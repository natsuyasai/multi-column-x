//! PC のメディア拡大表示（カーソルを乗せたメディアを別ウィンドウに大きく表示する）。
// コマンドを追加するまでは本体から参照されないため、一時的に未使用警告を抑える。
#![allow(dead_code)]

mod layout;
mod request;
mod state;
mod url;

/// 拡大表示するメディアの種類。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewKind {
    Photo,
    Video,
    Gif,
}
