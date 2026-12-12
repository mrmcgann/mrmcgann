package au.com.tyrebiter.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.TyrebiterApp
import au.com.tyrebiter.app.ui.TyrebiterTheme

class MainActivity : ComponentActivity() {
    private val api by lazy { TyrebiterApi(BuildConfig.SITE_URL) }
    private val shared by lazy { assets.open("shared.json").bufferedReader().use { TyrebiterApi.json.decodeFromString(Shared.serializer(), it.readText()) } }
    private var link by mutableStateOf<Route?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // a link the app was opened with (not again after the phone turns)
        if (savedInstanceState == null) link = Route.fromLink(intent?.data?.path)
        setContent {
            TyrebiterTheme {
                TyrebiterApp(api, shared, BuildConfig.SITE_URL, link) { link = null }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        Route.fromLink(intent.data?.path)?.let { link = it }
    }
}
