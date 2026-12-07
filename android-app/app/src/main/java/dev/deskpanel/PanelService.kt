package dev.deskpanel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.BitmapFactory
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Foreground service: keeps the WebSocket to the PC open, reconnects, discovers the PC over mDNS,
 * and drives the screen (off when the PC disappears, on when it comes back).
 */
class PanelService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var prefs: Prefs
    private lateinit var screen: ScreenController
    private val client = OkHttpClient.Builder()
        .pingInterval(10, TimeUnit.SECONDS)
        .connectTimeout(4, TimeUnit.SECONDS)
        .build()
    private var ws: WebSocket? = null
    private var reconnectJob: Job? = null
    private var offJob: Job? = null
    private var nsd: NsdManager? = null
    private var discovery: NsdManager.DiscoveryListener? = null
    private var failures = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        screen = ScreenController(this)
        startAsForeground()
        PanelRepo.sender = { msg -> ws?.send(msg) }
        startDiscovery()
        connect()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_RECONNECT) { failures = 0; ws?.cancel(); connect() }
        return START_STICKY
    }

    override fun onDestroy() {
        PanelRepo.sender = null
        ws?.cancel()
        discovery?.let { runCatching { nsd?.stopServiceDiscovery(it) } }
        scope.cancel()
        super.onDestroy()
    }

    private fun startAsForeground() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Conexión con el PC", NotificationManager.IMPORTANCE_MIN))
        val n = Notification.Builder(this, CHANNEL)
            .setContentTitle("DeskPanel")
            .setContentText("Conectado al PC cuando esté encendido")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(1, n)
        }
    }

    private fun connect() {
        reconnectJob?.cancel()
        if (!prefs.configured) { PanelRepo.conn.value = Conn.DISCONNECTED; return }
        PanelRepo.conn.value = Conn.CONNECTING
        val url = "ws://${prefs.host}:${prefs.port}/ws?token=${prefs.token}"
        ws = client.newWebSocket(Request.Builder().url(url).build(), Listener())
    }

    private fun scheduleReconnect() {
        reconnectJob?.cancel()
        // Fast retries while the PC is booting, slower once it has clearly been gone for a while.
        val wait = if (failures < 12) 5_000L else 15_000L
        reconnectJob = scope.launch { delay(wait); connect() }
    }

    private fun onConnected() {
        failures = 0
        PanelRepo.conn.value = Conn.CONNECTED
        PanelRepo.lastError.value = null
        offJob?.cancel(); offJob = null
        screen.wake()
    }

    private fun onLost(reason: String?, soon: Boolean = false) {
        failures++
        val wasConnected = PanelRepo.conn.value == Conn.CONNECTED
        PanelRepo.conn.value = Conn.DISCONNECTED
        PanelRepo.lastError.value = reason
        if (wasConnected || soon) {
            offJob?.cancel()
            val delayMs = if (soon) 5_000L else prefs.offDelaySec * 1000L
            offJob = scope.launch {
                delay(delayMs)
                if (PanelRepo.conn.value != Conn.CONNECTED) screen.sleep()
            }
        }
        scheduleReconnect()
    }

    private inner class Listener : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            scope.launch { onConnected() }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val j = runCatching { JSONObject(text) }.getOrNull() ?: return
            scope.launch {
                when (j.optString("type")) {
                    "state" -> {
                        j.optJSONObject("usage")?.let { PanelRepo.usage.value = parseUsage(it) }
                        handleMedia(j.optJSONObject("media"))
                        PanelRepo.discord.value = parseDiscord(j.optJSONObject("discord"))
                        PanelRepo.host.value = j.optString("host")
                    }
                    "discord" -> PanelRepo.discord.value = parseDiscord(j.optJSONObject("discord"))
                    "usage" -> j.optJSONObject("usage")?.let { PanelRepo.usage.value = parseUsage(it) }
                    "media" -> handleMedia(j.optJSONObject("media"))
                    "bye" -> { webSocket.close(1000, null); onLost("PC apagándose", soon = true) }
                }
            }
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            if (webSocket === ws && code != 1000) scope.launch { onLost(reason) }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            if (webSocket === ws) scope.launch {
                if (response?.code == 401) PanelRepo.lastError.value = "Token incorrecto"
                onLost(t.message)
            }
        }
    }

    private fun handleMedia(o: JSONObject?) {
        if (o == null || o == JSONObject.NULL) { PanelRepo.media.value = null; PanelRepo.art.value = null; return }
        val m = parseMedia(o) ?: return
        if (m.artKey != PanelRepo.media.value?.artKey) PanelRepo.art.value = null
        val art = o.optString("art", "")
        if (art.isNotEmpty() && art != "null") {
            runCatching {
                val bytes = Base64.decode(art, Base64.DEFAULT)
                PanelRepo.art.value = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            }
        }
        PanelRepo.media.value = m
    }

    /** mDNS: if the PC's IP changes (DHCP), pick up the new address automatically. */
    private fun startDiscovery() {
        val mgr = getSystemService(Context.NSD_SERVICE) as NsdManager
        nsd = mgr
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onServiceLost(serviceInfo: NsdServiceInfo) {}
            @Suppress("DEPRECATION")
            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                mgr.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
                    override fun onServiceResolved(info: NsdServiceInfo) {
                        val ip = info.host?.hostAddress ?: return
                        scope.launch {
                            if (ip != prefs.host || info.port != prefs.port) {
                                prefs.host = ip
                                prefs.port = info.port
                            }
                            if (PanelRepo.conn.value != Conn.CONNECTED) { failures = 0; connect() }
                        }
                    }
                })
            }
        }
        discovery = listener
        runCatching { mgr.discoverServices("_deskpanel._tcp.", NsdManager.PROTOCOL_DNS_SD, listener) }
    }

    companion object {
        private const val CHANNEL = "conn"
        const val ACTION_RECONNECT = "dev.deskpanel.RECONNECT"

        fun start(context: Context, reconnect: Boolean = false) {
            val i = Intent(context, PanelService::class.java)
            if (reconnect) i.action = ACTION_RECONNECT
            context.startForegroundService(i)
        }
    }
}
