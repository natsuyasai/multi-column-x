package com.natsuyasai.multicolumnx

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Profile API 非対応端末のアカウント切替で、共有 CookieManager を UI スレッドで操作することの契約テスト。 */
class AccountCookiesThreadContractTest {
  @Test
  fun `JNIスレッドから呼ばれるCookieの切替はUIスレッドで行う`() {
    val source = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt").readText())
    val open = source.indexOf('{', source.indexOf("fun setAccountCookies("))
    val body = source.substring(open, SourceText.matchingEnd(source, open))
    // removeAllCookies のコールバックは、呼び出したスレッドの Looper を必要とする
    assertTrue(Regex("""runOnUiThread\s*\{\s*webViewFactory\.setCookieForAccount\(accountId\)""").containsMatchIn(body))
  }
}