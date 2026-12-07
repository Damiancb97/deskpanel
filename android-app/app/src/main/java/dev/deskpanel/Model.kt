package dev.deskpanel

import org.json.JSONObject

data class Window(val usedPercent: Double?, val resetsAt: Long?, val tokens: Long? = null)

/** A group of models sharing a 5-hour and a weekly limit (Antigravity). */
data class QuotaGroup(val label: String, val fiveHour: Window?, val weekly: Window?)

data class ToolUsage(
    val available: Boolean,
    val reason: String? = null,
    val plan: String? = null,
    val fiveHour: Window? = null,
    val weekly: Window? = null,
    val models: List<Pair<String, Window>> = emptyList(),
    val groups: List<QuotaGroup> = emptyList(),
)

/** Battery of a wireless peripheral (type: mouse, headset, keyboard...). */
data class DeviceBattery(val name: String, val type: String, val percent: Int, val charging: Boolean)

data class Usage(
    val claude: ToolUsage,
    val codex: ToolUsage,
    val antigravity: ToolUsage,
    val updatedAt: Long,
    val devices: List<DeviceBattery> = emptyList(),
)

private fun parseDevices(o: JSONObject?): List<DeviceBattery> {
    val arr = o?.optJSONArray("devices") ?: return emptyList()
    return (0 until arr.length()).map { i ->
        val d = arr.getJSONObject(i)
        DeviceBattery(d.optString("name"), d.optString("type"), d.optInt("percent"), d.optBoolean("charging"))
    }
}

/** Discord voice state; null in PanelRepo means the PC uses keyboard shortcuts (no state). */
data class DiscordState(val connected: Boolean, val mute: Boolean, val deaf: Boolean, val error: String?)

fun parseDiscord(o: JSONObject?): DiscordState? = o?.let {
    DiscordState(it.optBoolean("connected"), it.optBoolean("mute"), it.optBoolean("deaf"), it.optStr("error"))
}

data class Media(
    val app: String?,
    val title: String,
    val artist: String,
    val playing: Boolean,
    val artKey: String?,
    /** App volume 0..1 in the Windows mixer, null when the app has no audio session. */
    val volume: Double?,
)

private fun JSONObject.optNum(key: String): Double? = if (has(key) && !isNull(key)) optDouble(key) else null
private fun JSONObject.optLongOrNull(key: String): Long? = if (has(key) && !isNull(key)) optLong(key) else null
private fun JSONObject.optStr(key: String): String? = if (has(key) && !isNull(key)) optString(key) else null

private fun parseWindow(o: JSONObject?): Window? = o?.let {
    Window(it.optNum("usedPercent"), it.optLongOrNull("resetsAt"), it.optLongOrNull("tokens"))
}

private fun parseTool(o: JSONObject?): ToolUsage {
    if (o == null) return ToolUsage(false, "sin datos")
    val models = mutableListOf<Pair<String, Window>>()
    o.optJSONArray("models")?.let { arr ->
        for (i in 0 until arr.length()) {
            val m = arr.getJSONObject(i)
            models += m.optString("label") to Window(m.optNum("usedPercent"), m.optLongOrNull("resetsAt"))
        }
    }
    val groups = mutableListOf<QuotaGroup>()
    o.optJSONArray("groups")?.let { arr ->
        for (i in 0 until arr.length()) {
            val g = arr.getJSONObject(i)
            groups += QuotaGroup(
                g.optString("label"),
                parseWindow(g.optJSONObject("fiveHour")),
                parseWindow(g.optJSONObject("weekly")),
            )
        }
    }
    return ToolUsage(
        groups = groups,
        available = o.optBoolean("available"),
        reason = o.optStr("reason"),
        plan = o.optStr("plan"),
        fiveHour = parseWindow(o.optJSONObject("fiveHour")),
        weekly = parseWindow(o.optJSONObject("weekly")),
        models = models,
    )
}

fun parseUsage(o: JSONObject) = Usage(
    claude = parseTool(o.optJSONObject("claude")),
    codex = parseTool(o.optJSONObject("codex")),
    antigravity = parseTool(o.optJSONObject("antigravity")),
    updatedAt = o.optLong("updatedAt"),
    devices = parseDevices(o.optJSONObject("devices")),
)

fun parseMedia(o: JSONObject?): Media? = o?.let {
    Media(
        app = it.optStr("app"),
        title = it.optString("title"),
        artist = it.optString("artist"),
        playing = it.optBoolean("playing"),
        artKey = it.optStr("artKey"),
        volume = it.optNum("volume"),
    )
}
