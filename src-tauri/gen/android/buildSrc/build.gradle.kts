plugins {
    `kotlin-dsl`
}

gradlePlugin {
    plugins {
        create("pluginsForCoolKids") {
            id = "rust"
            implementationClass = "RustPlugin"
        }
    }
}

repositories {
    google()
    mavenCentral()
}

dependencies {
    compileOnly(gradleApi())
    implementation("com.android.tools.build:gradle:8.13.2")
    // AGP が推移的に引く既知の脆弱な版を修正版へ引き上げる（ビルド時のみ使われ、APK には入らない）。
    // AGP のクラスはこの buildSrc のクラスローダーから読まれるため、ここでの解決結果が実際に使われる。
    // ルートの build.gradle.kts の buildscript にも同じ指定がある（両方を揃えて更新すること）。
    implementation(platform("io.netty:netty-bom:4.1.139.Final"))
    constraints {
        implementation("com.google.guava:guava:33.8.0-jre")
        implementation("org.apache.commons:commons-compress:1.28.0")
        implementation("org.bitbucket.b_c:jose4j:0.9.7")
        implementation("org.bouncycastle:bcprov-jdk18on:1.87")
        implementation("org.bouncycastle:bcpkix-jdk18on:1.87")
        implementation("org.bouncycastle:bcutil-jdk18on:1.87")
        implementation("org.jdom:jdom2:2.0.6.1")
    }
}

