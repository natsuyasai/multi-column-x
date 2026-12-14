buildscript {
  repositories {
    google()
    mavenCentral()
    gradlePluginPortal()
  }
  dependencies {
    classpath("com.android.tools.build:gradle:8.13.2")
    classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.21")
    classpath("org.jlleitschuh.gradle:ktlint-gradle:14.2.0")
    // AGP が推移的に引く既知の脆弱な版を修正版へ引き上げる（ビルド時のみ使われ、APK には入らない）。
    // buildSrc/build.gradle.kts にも同じ指定がある（両方を揃えて更新すること）。
    classpath(platform("io.netty:netty-bom:4.1.139.Final"))
    constraints {
      classpath("com.google.guava:guava:33.8.0-jre")
      classpath("org.apache.commons:commons-compress:1.28.0")
      classpath("org.bitbucket.b_c:jose4j:0.9.7")
      classpath("org.bouncycastle:bcprov-jdk18on:1.87")
      classpath("org.bouncycastle:bcpkix-jdk18on:1.87")
      classpath("org.bouncycastle:bcutil-jdk18on:1.87")
      classpath("org.jdom:jdom2:2.0.6.1")
    }
  }
}

allprojects {
  repositories {
    google()
    mavenCentral()
  }
}

// ktlint は自プロジェクトの app モジュールのみに適用する
// Tauri が自動生成する generated/ ディレクトリは対象外とする
project(":app") {
  apply(plugin = "org.jlleitschuh.gradle.ktlint")
  configure<org.jlleitschuh.gradle.ktlint.KtlintExtension> {
    filter {
      exclude("**/generated/**")
    }
  }
  // ktlint が引く logback 1.3 系には既知の脆弱性があり、1.3 系の修正版が無いため 1.5 系へ引き上げる。
  // ktlint は Gradle のワーカー（JDK 17）で動くため、Java 11 以上が要る 1.5 系でも動作する。
  configurations.matching { it.name.startsWith("ktlint") }.configureEach {
    resolutionStrategy.eachDependency {
      if (requested.group == "ch.qos.logback") {
        useVersion("1.5.38")
        because("CVE-2025-11226 などの修正版")
      }
    }
  }
}

tasks.register("clean").configure {
  delete("build")
}