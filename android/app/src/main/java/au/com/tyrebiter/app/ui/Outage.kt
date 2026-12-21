package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.ReachBanner

/**
 * Across the top of every screen while Tyrebiter can't be reached but its status page can (docs/legal-basis.md section
 * 59): what the status page says, and the way to it (in the phone's browser: it's kept apart from the site). TalkBack
 * reads it out when it comes up. The iPhone app's OutageBanner.
 */
@Composable
fun OutageBanner(banner: ReachBanner, link: String?, onLink: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(C.badBg).statusBarsPadding().padding(horizontal = 20.dp, vertical = 12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(banner.title, style = T.strong.copy(color = C.badInk), modifier = Modifier.semantics { heading() })
        banner.line?.let { Text(it, style = T.small.copy(color = C.badInk)) }
        if (link != null) {
            Text(
                link, style = T.label.copy(color = C.badInk, textDecoration = TextDecoration.Underline),
                modifier = Modifier.clickable(role = Role.Button, onClick = onLink).padding(vertical = 4.dp),
            )
        }
    }
}
