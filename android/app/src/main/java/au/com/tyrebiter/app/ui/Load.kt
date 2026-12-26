package au.com.tyrebiter.app.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.tyrebiter.app.data.NotFound
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** Something a screen loads from the API: still coming, here, gone, or failed (with a way to try again). */
sealed interface Load<out T> {
    data object Loading : Load<Nothing>
    data class Ready<T>(val value: T) : Load<T>
    data object Missing : Load<Nothing>
    data object Failed : Load<Nothing>
}

/** Loads once, survives the phone turning, and reloads on request (pull to refresh, "Try again"). */
class LoadModel<T>(private val fetch: suspend () -> T) : ViewModel() {
    private val _state = MutableStateFlow<Load<T>>(Load.Loading)
    val state: StateFlow<Load<T>> = _state.asStateFlow()
    private val _refreshing = MutableStateFlow(false)
    val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

    init { load(first = true) }

    fun reload() = load(first = false)

    /** Asked again without the spinner: back in the app after being away. */
    fun again() = load(first = true)

    private fun load(first: Boolean) {
        if (!first) _refreshing.value = true
        viewModelScope.launch {
            _state.value = try {
                Load.Ready(fetch())
            } catch (_: NotFound) {
                Load.Missing
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                // keep what's on screen when a refresh fails
                (_state.value as? Load.Ready) ?: Load.Failed
            } finally {
                _refreshing.value = false
            }
        }
    }
}
