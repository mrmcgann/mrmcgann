package au.com.tyrebiter.app.ui

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.VideoWords

/**
 * A listing's YouTube video in its photos (migration 124), after its spin, as the website places it: a page of its own
 * with a play button, opened on YouTube (nothing from YouTube is loaded in the app).
 */
@Composable
fun VideoPage(id: String, title: String, shared: Shared, modifier: Modifier = Modifier) {
    val v = shared.words.video
    val context = LocalContext.current
    val label = v.playLabel(title)
    Box(
        modifier.fillMaxSize().background(C.night).clickable(role = Role.Button, onClickLabel = label) { openVideo(context, id) }.semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Tag(v["tag"], Color.White, Modifier.align(Alignment.TopStart).padding(12.dp))
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(64.dp).background(Color.White, CircleShape), contentAlignment = Alignment.Center) {
                Text("▶", style = T.h.copy(color = C.on(Color.White), fontSize = 24.sp), modifier = Modifier.padding(start = 4.dp))
            }
            Text(v["play"], style = T.strong.copy(color = Color.White))
            Text(v["app"], style = T.small.copy(color = Color.White.copy(alpha = 0.78f)))
        }
    }
}

/** A listing's video on YouTube: the YouTube app when it's on the phone (it opens YouTube's links), else the browser. */
fun openVideo(context: Context, id: String) {
    val url = VideoWords.watch(id)
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
        Browser.open(context, url)
    }
}
