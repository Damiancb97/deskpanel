package dev.deskpanel.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BatteryFull
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.Headset
import androidx.compose.material.icons.filled.HeadsetOff
import androidx.compose.material.icons.filled.Keyboard
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Mouse
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.deskpanel.Conn
import dev.deskpanel.DeviceBattery
import dev.deskpanel.PanelRepo
import dev.deskpanel.QuotaGroup
import dev.deskpanel.ToolUsage
import dev.deskpanel.Window
import kotlinx.coroutines.delay
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.random.Random

private val Bg = Color(0xFF000000)
private val Card = Color(0xFF111114)
private val Text1 = Color(0xFFEDEDED)
private val Text2 = Color(0xFF8A8A93)
private val Track = Color(0xFF26262C)
private val Ok = Color(0xFF4ADE80)
private val Warn = Color(0xFFF59E0B)
private val Bad = Color(0xFFEF4444)

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Dashboard(onOpenSettings: () -> Unit) {
    val conn by PanelRepo.conn.collectAsStateWithLifecycle()
    val usage by PanelRepo.usage.collectAsStateWithLifecycle()
    val error by PanelRepo.lastError.collectAsStateWithLifecycle()

    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    // Anti burn-in: shift everything by a few pixels every 3 minutes.
    var shift by remember { mutableStateOf(0 to 0) }
    LaunchedEffect(Unit) {
        var n = 0
        while (true) {
            delay(1000); now = System.currentTimeMillis()
            if (++n % 180 == 0) shift = Random.nextInt(-6, 7) to Random.nextInt(-6, 7)
        }
    }

    Box(Modifier.fillMaxSize().background(Bg)) {
        Column(
            Modifier.fillMaxSize().offset(shift.first.dp, shift.second.dp).padding(horizontal = 20.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            // Header: clock + connection. Long-press to open settings.
            Row(
                Modifier.fillMaxWidth().combinedClickable(onClick = {}, onLongClick = onOpenSettings),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(now)), color = Text1, fontSize = 28.sp, fontWeight = FontWeight.Light)
                Spacer(Modifier.width(28.dp))
                usage?.devices?.forEach { BatteryChip(it) }
                Spacer(Modifier.weight(1f))
                val (dot, label) = when (conn) {
                    Conn.CONNECTED -> Ok to "PC conectado"
                    Conn.CONNECTING -> Warn to "Conectando…"
                    Conn.DISCONNECTED -> Bad to (error ?: "PC desconectado")
                }
                Box(Modifier.size(10.dp).clip(CircleShape).background(dot))
                Spacer(Modifier.width(8.dp))
                Text(label, color = Text2, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }

            Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Column(Modifier.weight(1.4f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    val u = usage
                    ToolCard("Claude", u?.claude, now, Modifier.weight(1f))
                    ToolCard("Codex", u?.codex, now, Modifier.weight(1f))
                    ToolCard("Antigravity", u?.antigravity, now, Modifier.weight(1f))
                }
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    MediaCard(Modifier.weight(1.6f))
                    DiscordCard(Modifier.weight(1f))
                }
            }
        }
    }
}

/** Peripheral battery in the header: device icon + percentage, red when low, bolt when charging. */
@Composable
private fun BatteryChip(d: DeviceBattery) {
    val icon = when (d.type) {
        "mouse" -> Icons.Filled.Mouse
        "headset" -> Icons.Filled.Headset
        "keyboard" -> Icons.Filled.Keyboard
        else -> Icons.Filled.BatteryFull
    }
    val color = when { d.charging -> Ok; d.percent <= 15 -> Bad; d.percent <= 30 -> Warn; else -> Text1 }
    Row(
        Modifier.padding(end = 10.dp).clip(RoundedCornerShape(12.dp)).background(Card).padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, d.name, tint = Text2, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(6.dp))
        Text("${d.percent} %", color = color, fontSize = 14.sp)
        if (d.charging) Icon(Icons.Filled.Bolt, "cargando", tint = Ok, modifier = Modifier.size(16.dp))
    }
}

@Composable
private fun CardBox(modifier: Modifier, content: @Composable () -> Unit) {
    Box(modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Card).padding(horizontal = 16.dp, vertical = 10.dp)) { content() }
}

@Composable
private fun ToolCard(name: String, t: ToolUsage?, now: Long, modifier: Modifier) {
    CardBox(modifier) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(name, color = Text1, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                t?.plan?.let { Text("  ${it.uppercase()}", color = Text2, fontSize = 12.sp) }
            }
            when {
                t == null -> Text("Esperando datos…", color = Text2)
                !t.available -> Text(t.reason ?: "No disponible", color = Text2, fontSize = 14.sp)
                t.groups.isNotEmpty() -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    t.groups.take(2).forEach { GroupRow(it, now) }
                }
                t.models.isNotEmpty() -> Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    t.models.take(3).forEach { (label, w) -> UsageRow(label, w, now, Modifier.weight(1f)) }
                }
                else -> Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    UsageRow("5 h", t.fiveHour ?: Window(null, null), now, Modifier.weight(1f))
                    UsageRow("Semana", t.weekly ?: Window(null, null), now, Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun UsageRow(label: String, w: Window, now: Long, modifier: Modifier = Modifier) {
    Column(modifier) {
        Row(verticalAlignment = Alignment.Bottom) {
            Text(label, color = Text2, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            val main = w.usedPercent?.let { "${it.toInt()} %" } ?: w.tokens?.let { formatTokens(it) } ?: "—"
            Text(main, color = Text1, fontSize = 15.sp, fontWeight = FontWeight.Medium)
        }
        Text(
            w.resetsAt?.takeIf { it > now }?.let { "se reinicia ${formatReset(it, now)} (en ${formatLeft(it - now)})" }
                ?: if (w.usedPercent == 0.0) "sin uso reciente" else " ",
            color = Text2, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        w.usedPercent?.let { pct ->
            Spacer(Modifier.height(3.dp))
            Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(4.dp)).background(Track)) {
                val c = when { pct >= 90 -> Bad; pct >= 70 -> Warn; else -> Ok }
                Box(Modifier.fillMaxWidth((pct / 100.0).coerceIn(0.0, 1.0).toFloat()).fillMaxHeight().background(c))
            }
        }
    }
}

/** One model group (Antigravity): name, then 5 h and weekly side by side in a single compact line. */
@Composable
private fun GroupRow(g: QuotaGroup, now: Long) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(g.label, color = Text1, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(84.dp))
        MiniWindow("5 h", g.fiveHour, now, Modifier.weight(1f))
        Spacer(Modifier.width(14.dp))
        MiniWindow("Semana", g.weekly, now, Modifier.weight(1f))
    }
}

@Composable
private fun MiniWindow(label: String, w: Window?, now: Long, modifier: Modifier) {
    Column(modifier) {
        Row(verticalAlignment = Alignment.Bottom) {
            val reset = w?.resetsAt?.takeIf { it > now }?.let { " · ${formatResetShort(it, now)}" } ?: ""
            Text("$label$reset", color = Text2, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(w?.usedPercent?.let { "${it.toInt()} %" } ?: "—", color = Text1, fontSize = 13.sp, fontWeight = FontWeight.Medium)
        }
        Spacer(Modifier.height(2.dp))
        UsageBar(w?.usedPercent ?: 0.0, height = 5)
    }
}

@Composable
private fun UsageBar(pct: Double, height: Int = 6) {
    Box(Modifier.fillMaxWidth().height(height.dp).clip(RoundedCornerShape(3.dp)).background(Track)) {
        val c = when { pct >= 90 -> Bad; pct >= 70 -> Warn; else -> Ok }
        Box(Modifier.fillMaxWidth((pct / 100.0).coerceIn(0.0, 1.0).toFloat()).fillMaxHeight().background(c))
    }
}

@Composable
private fun MediaCard(modifier: Modifier) {
    val media by PanelRepo.media.collectAsStateWithLifecycle()
    val art by PanelRepo.art.collectAsStateWithLifecycle()
    CardBox(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(96.dp).clip(RoundedCornerShape(12.dp)).background(Track)) {
                art?.let { Image(it.asImageBitmap(), null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
            }
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                val m = media
                Text(m?.title?.ifBlank { null } ?: "Nada sonando", color = Text1, fontSize = 17.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(m?.artist ?: "", color = Text2, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    RoundButton(Icons.Filled.SkipPrevious) { PanelRepo.command("prev") }
                    RoundButton(if (m?.playing == true) Icons.Filled.Pause else Icons.Filled.PlayArrow, big = true) { PanelRepo.command("playpause") }
                    RoundButton(Icons.Filled.SkipNext) { PanelRepo.command("next") }
                }
                m?.volume?.let { VolumeSlider(it) }
            }
        }
    }
}

/**
 * Volume of the playing app (Windows mixer). While dragging, the slider shows the local value and
 * sends it (throttled); afterwards it follows the PC again once the PC reports the new level.
 */
@Composable
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
private fun VolumeSlider(remote: Double) {
    var local by remember { mutableStateOf<Float?>(null) }
    var lastSentAt by remember { mutableLongStateOf(0L) }
    LaunchedEffect(remote) {
        val l = local
        if (l != null && kotlin.math.abs(l - remote) < 0.02) local = null
    }
    LaunchedEffect(local) {
        if (local != null) { delay(3000); local = null } // give up waiting for the PC to confirm
    }
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 6.dp)) {
        Icon(Icons.Filled.VolumeUp, null, tint = Text2, modifier = Modifier.size(20.dp))
        Slider(
            value = local ?: remote.toFloat(),
            onValueChange = { v ->
                local = v
                val now = System.currentTimeMillis()
                if (now - lastSentAt > 120) { lastSentAt = now; PanelRepo.command("volume", v.toDouble()) }
            },
            onValueChangeFinished = { local?.let { PanelRepo.command("volume", it.toDouble()) } },
            colors = SliderDefaults.colors(thumbColor = Text1, activeTrackColor = Ok, inactiveTrackColor = Track),
            thumb = { Box(Modifier.size(18.dp).clip(CircleShape).background(Text1)) },
            track = { s ->
                SliderDefaults.Track(
                    sliderState = s,
                    modifier = Modifier.height(6.dp),
                    colors = SliderDefaults.colors(activeTrackColor = Ok, inactiveTrackColor = Track),
                    drawStopIndicator = null,
                    thumbTrackGapSize = 0.dp,
                )
            },
            modifier = Modifier.weight(1f).padding(horizontal = 6.dp),
        )
        Text("${((local ?: remote.toFloat()) * 100).toInt()} %", color = Text2, fontSize = 12.sp, modifier = Modifier.width(40.dp))
    }
}

@Composable
private fun DiscordCard(modifier: Modifier) {
    val d by PanelRepo.discord.collectAsStateWithLifecycle()
    CardBox(modifier) {
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            // RPC status line only when something needs attention (not connected / authorize).
            val s = d
            if (s != null && !s.connected) {
                Text(s.error ?: "Conectando con Discord…", color = Warn, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val muted = s?.mute == true || s?.deaf == true
                BigToggle(if (muted) "Silenciado" else "Silenciar", Icons.Filled.MicOff, Modifier.weight(1f), active = muted) {
                    PanelRepo.command("discord-mute")
                }
                BigToggle(if (s?.deaf == true) "Ensordecido" else "Ensordecer", Icons.Filled.HeadsetOff, Modifier.weight(1f), active = s?.deaf == true) {
                    PanelRepo.command("discord-deafen")
                }
            }
        }
    }
}

@Composable
private fun RoundButton(icon: ImageVector, big: Boolean = false, onClick: () -> Unit) {
    val s = if (big) 52.dp else 44.dp
    Box(
        Modifier.size(s).clip(CircleShape).background(if (big) Text1 else Track)
            .combinedClickableCompat(onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, null, tint = if (big) Bg else Text1) }
}

@Composable
private fun BigToggle(label: String, icon: ImageVector, modifier: Modifier, active: Boolean = false, onClick: () -> Unit) {
    Column(
        modifier.fillMaxHeight().clip(RoundedCornerShape(14.dp)).background(if (active) Bad else Track).combinedClickableCompat(onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(icon, null, tint = Text1, modifier = Modifier.size(30.dp))
        Spacer(Modifier.height(6.dp))
        Text(label, color = Text1, fontSize = 14.sp)
    }
}

@OptIn(ExperimentalFoundationApi::class)
private fun Modifier.combinedClickableCompat(onClick: () -> Unit) = this.combinedClickable(onClick = onClick)

private fun formatTokens(n: Long) = when {
    n >= 1_000_000 -> String.format(Locale.US, "%.1fM tokens", n / 1e6)
    n >= 1_000 -> String.format(Locale.US, "%.0fk tokens", n / 1e3)
    else -> "$n tokens"
}

/** "a las 15:30" if it is within the next 24 h, otherwise "el lun 09:00". */
private fun formatReset(at: Long, now: Long): String {
    val time = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(at))
    if (at - now < 24 * 3600_000L) return "a las $time"
    val day = SimpleDateFormat("EEE", Locale("es", "ES")).format(Date(at)).trimEnd('.')
    return "el $day $time"
}

/** "05:30" within 24 h, otherwise "sáb 23:30". */
private fun formatResetShort(at: Long, now: Long): String {
    val time = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(at))
    if (at - now < 24 * 3600_000L) return time
    return "${SimpleDateFormat("EEE", Locale("es", "ES")).format(Date(at)).trimEnd('.')} $time"
}

private fun formatLeft(ms: Long): String {
    val m = ms / 60_000
    val d = m / 1440; val h = (m % 1440) / 60; val mm = m % 60
    return when { d > 0 -> "${d}d ${h}h"; h > 0 -> "${h}h ${mm}m"; else -> "${mm}m" }
}
