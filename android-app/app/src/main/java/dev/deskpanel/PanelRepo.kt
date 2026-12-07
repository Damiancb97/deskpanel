package dev.deskpanel

import android.graphics.Bitmap
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

enum class Conn { DISCONNECTED, CONNECTING, CONNECTED }

/** Process-wide state shared by the service (writer) and the UI (reader). */
object PanelRepo {
    val conn = MutableStateFlow(Conn.DISCONNECTED)
    val usage = MutableStateFlow<Usage?>(null)
    val media = MutableStateFlow<Media?>(null)
    val art = MutableStateFlow<Bitmap?>(null)
    val discord = MutableStateFlow<DiscordState?>(null)
    val host = MutableStateFlow<String?>(null)
    val lastError = MutableStateFlow<String?>(null)

    /** Set by the service; the UI calls it to send commands to the PC. */
    @Volatile var sender: ((String) -> Unit)? = null

    fun command(cmd: String, value: Double? = null) {
        val extra = value?.let { ",\"value\":${"%.3f".format(java.util.Locale.US, it)}" } ?: ""
        sender?.invoke("""{"type":"cmd","cmd":"$cmd"$extra}""")
    }

    val connState: StateFlow<Conn> get() = conn
}
