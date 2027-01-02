package au.com.tyrebiter.app

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import au.com.tyrebiter.app.ui.TyrebiterTheme
import java.io.File

/**
 * What every picture is drawn in: the app's own theme, with its words looked at as they're laid out. A word that's broken in
 * two to fit, or words that are cut short, go in build/words.txt with the picture they're in: nothing should be in it when
 * somebody's words are twice the size, and CI says so if there is.
 *
 * TYREBITER_TWICE=1 draws every picture with its words twice the size, to look for the same in all of them (the pictures
 * themselves are then all different, so never accept those).
 */
@Composable
internal fun Drawn(content: @Composable () -> Unit) {
    val picture = remember { Thread.currentThread().stackTrace.map { it.methodName }.firstOrNull { it.endsWith("Preview") } ?: "?" }
    val given = LocalDensity.current
    val twice = given.fontScale >= 2f || everyOne
    // a picture can't be taller than 3,000, and a page with its words twice the size is: those are drawn half as wide and as tall, with two dots for each of ours
    val density = if (given.fontScale >= 2f && given.density == 2f) Half(given) else if (everyOne) Density(given.density, 2f) else given
    val view = LocalView.current
    CompositionLocalProvider(LocalDensity provides density) {
        TyrebiterTheme {
            Box(
                Modifier.onGloballyPositioned { if (twice) (view as? ViewRootForTest)?.let { lookAt(it.semanticsOwner.unmergedRootSemanticsNode, picture) } },
                propagateMinConstraints = true,
            ) { content() }
        }
    }
}

private val everyOne = System.getenv("TYREBITER_TWICE") == "1"

/** Half as many dots for each of our measures; words as big as Android makes them (it makes the biggest ones grow less). */
private class Half(private val of: Density) : Density {
    override val density = of.density / 2
    override val fontScale = of.fontScale
    override fun TextUnit.toDp(): Dp = with(of) { this@toDp.toDp() }
    override fun Dp.toSp(): TextUnit = with(of) { this@toSp.toSp() }
}

private val said = mutableSetOf<String>()
private val notes by lazy { File(listOf("app/build", "build").map(::File).first { it.exists() }, "words.txt") }

private fun lookAt(node: SemanticsNode, picture: String) {
    val found = mutableListOf<TextLayoutResult>()
    node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(found)
    found.forEach { laid ->
        val words = laid.layoutInput.text.text
        val broken = (0 until laid.lineCount - 1).map(laid::getLineEnd).firstOrNull { end ->
            end in 1 until words.length && !words[end - 1].isWhitespace() && !words[end].isWhitespace() && words[end - 1] !in BREAKS &&
                !unbreakable(words.substring(0, end).takeLastWhile { !it.isWhitespace() } + words.substring(end).takeWhile { !it.isWhitespace() })
        }
        val cut = laid.didOverflowHeight || (0 until laid.lineCount).any(laid::isLineEllipsized)
        val why = if (broken != null) "broken \"${words.substring(0, broken).takeLast(24)}|${words.substring(broken).take(16)}\"" else if (cut) "cut \"$words\"" else return@forEach
        val line = "$picture: ${why.replace('\n', ' ')}"
        synchronized(said) { if (said.add(line)) notes.appendText(line + "\n") }
    }
    node.children.forEach { lookAt(it, picture) }
}

/** A web address, an email address or a VIN has nowhere to break, so it may break anywhere. */
private fun unbreakable(word: String) = '@' in word || Regex("[a-z0-9]\\.[a-z]{2}").containsMatchIn(word) || (word.length > 11 && word.any { it.isDigit() } && '$' !in word)

/** Where a line may end inside what's written together. */
private const val BREAKS = "-–—/·›"
