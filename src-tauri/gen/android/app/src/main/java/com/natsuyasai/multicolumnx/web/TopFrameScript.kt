package com.natsuyasai.multicolumnx.web

/**
 * addDocumentStartJavaScript のスクリプトを、トップフレームだけで動くように包む。
 *
 * この API は一致するオリジンのすべてのフレーム（iframe を含む）で動き、フレームを絞る指定が無い。
 * [script] は最後が行コメントでもよいよう、前後を改行で区切る。
 * ブロックではなく関数で包むのは、連結したスクリプト間に同名の var と function があっても構文エラーにしないため。
 * スクリプト同士の受け渡しは window のプロパティで行うこと（トップレベルの var はグローバルにならない）。
 */
fun topFrameOnly(script: String): String = "(function () {\nif (window.top !== window) return;\n$script\n}).call(window);"