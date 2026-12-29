plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    // screenshots of the screens, drawn on the build machine (no phone needed) and checked in CI
    alias(libs.plugins.screenshot)
}

/**
 * One of the app's public settings: -Ptyrebiter.<name>=… (or in gradle.properties), else TYREBITER_<NAME> in the
 * environment (CI), else none.
 */
fun setting(name: String): String {
    val env = "TYREBITER_" + name.replace(Regex("([a-z])([A-Z])"), "$1_$2").uppercase()
    return providers.gradleProperty("tyrebiter.$name").orElse(providers.environmentVariable(env)).getOrElse("").trim()
}

/** A setting as Java text in BuildConfig (only letters, digits and - : . _ go in). */
fun quoted(value: String): String {
    require(Regex("^[A-Za-z0-9:._-]*$").matches(value)) { "a Firebase setting has a character it can't have: $value" }
    return "\"$value\""
}

android {
    // the same app (and store listing) as the first Tyrebiter app
    namespace = "au.com.tyrebiter.app"
    // Android 17 with its second minor update (Compose and the image library need 37.1 or later)
    compileSdk {
        version = release(37) {
            minorApiLevel = 2
        }
    }

    defaultConfig {
        applicationId = "au.com.tyrebiter.app"
        minSdk = 26
        targetSdk = 37
        versionCode = 2
        versionName = "2.0.0"
        // the API: the website's own address (Fastly sends /api to the API on Google Cloud)
        buildConfigField("String", "SITE_URL", "\"https://tyrebiter.com.au\"")
        // alerts through Firebase Cloud Messaging: the Firebase app's four public settings (android/README.md); without
        // them the app runs without push
        buildConfigField("String", "FCM_PROJECT_ID", quoted(setting("fcmProjectId")))
        buildConfigField("String", "FCM_APP_ID", quoted(setting("fcmAppId")))
        buildConfigField("String", "FCM_API_KEY", quoted(setting("fcmApiKey")))
        buildConfigField("String", "FCM_SENDER_ID", quoted(setting("fcmSenderId")))
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    experimentalProperties["android.experimental.enableScreenshotTest"] = true

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.okhttp)
    implementation(libs.serialization.json)
    implementation(libs.coroutines.android)
    implementation(libs.coil.compose)
    implementation(libs.coil.network)
    implementation(libs.firebase.messaging)
    // Google Play services ask for an old Fragment; asking for alerts (the activity's result API) needs 1.3 or later
    implementation(libs.fragment)
    // Stripe's card sheet (a top-up by card, saved cards and the bank's check on one: migration 132)
    implementation(libs.stripe.paymentsheet)
    // the phone's own check before a saved card pays
    implementation(libs.biometric)
    // the camera, for taking a listing's 360° spin (build 17), and sending it once there's a connection
    implementation(libs.camera.core)
    implementation(libs.camera.camera2)
    implementation(libs.camera.lifecycle)
    implementation(libs.camera.view)
    implementation(libs.work.runtime)
    // passkeys (our own sign-in): Credential Manager, and Google Play services' passkeys below Android 14
    implementation(libs.credentials)
    implementation(libs.credentials.play.services)
    testImplementation(libs.junit)
    screenshotTestImplementation(libs.screenshot.validation.api)
    screenshotTestImplementation(libs.compose.ui.tooling)
}

// the screens are drawn one after another in one process, day and night, some of them very long: more room than its 512 MB
// and what it drew each one on is only given back when the process ends, so all of them together want more than 8 GB. -Pscreens=first
// is the ones whose names start with A to L and -Pscreens=rest the others, about half each: two runs, one after the other
val screens = providers.gradleProperty("screens")
tasks.withType<Test>().matching { it.name.contains("ScreenshotTest") }.configureEach {
    maxHeapSize = "2g"
    val first = ('A'..'L').map { "*ScreensKt.$it*" }
    when (screens.orNull) {
        "first" -> filter { first.forEach { includeTestsMatching(it) } }
        "rest" -> filter { first.forEach { excludeTestsMatching(it) } }
    }
}
