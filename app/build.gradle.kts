plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.tebakkata.live"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.tebakkata.live"
        minSdk = 24
        targetSdk = 34
        versionCode = 6
        versionName = "1.5"
    }

    // Keystore disimpan di repo supaya tanda tangan APK selalu sama.
    // Jadi APK baru bisa menimpa yang lama tanpa uninstall (leaderboard aman).
    signingConfigs {
        getByName("debug") {
            storeFile = rootProject.file("keystore/debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // Satu-satunya dependency: menyuntikkan hook ke halaman TikTok sebelum script-nya jalan.
    implementation("androidx.webkit:webkit:1.11.0")
}
