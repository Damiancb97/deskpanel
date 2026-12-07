package dev.deskpanel

import android.content.Context

class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("deskpanel", Context.MODE_PRIVATE)

    var host: String
        get() = sp.getString("host", "") ?: ""
        set(v) = sp.edit().putString("host", v).apply()

    var port: Int
        get() = sp.getInt("port", 8787)
        set(v) = sp.edit().putInt("port", v).apply()

    var token: String
        get() = sp.getString("token", "") ?: ""
        set(v) = sp.edit().putString("token", v).apply()

    /** Seconds without the PC before the screen is turned off. */
    var offDelaySec: Int
        get() = sp.getInt("offDelay", 30)
        set(v) = sp.edit().putInt("offDelay", v).apply()

    val configured get() = host.isNotBlank() && token.isNotBlank()
}
