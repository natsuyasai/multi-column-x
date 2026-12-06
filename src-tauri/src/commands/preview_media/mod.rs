//! 拡大表示で扱うメディアの種類と URL の検証（デスクトップと Android で共有する）。

pub(crate) mod url;

/// 拡大表示するメディアの種類。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewKind {
    Photo,
    Video,
    Gif,
}
