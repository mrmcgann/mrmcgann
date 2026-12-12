package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/**
 * A member's tab before they sign in: what it's for, and joining or signing in. Signing in opens the website for now;
 * the app's own sign-in (and the tab's contents) come with the member screens.
 */
@Composable
fun SignedOut(heading: String, title: String, sub: String, nav: Nav, next: String) {
    Column(
        Modifier.fillMaxSize().background(C.bg).verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Text(heading, style = T.d2, modifier = Modifier.semantics { heading() })
        Empty(title, sub) {
            PillButton("Join free", { nav.web("/join?next=$next") }, Modifier.fillMaxWidth())
            PillButton("Sign in", { nav.web("/signin?next=$next") }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
        }
    }
}
