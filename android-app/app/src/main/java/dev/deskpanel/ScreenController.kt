package dev.deskpanel

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.provider.Settings

/** Turns the screen off when the PC goes away and back on when it returns. */
class ScreenController(private val context: Context) {
    private val dpm = context.getSystemService(DevicePolicyManager::class.java)
    private val pm = context.getSystemService(PowerManager::class.java)
    val admin = ComponentName(context, AdminReceiver::class.java)

    val isAdmin get() = dpm.isAdminActive(admin)
    val canDrawOverlays get() = Settings.canDrawOverlays(context)

    fun sleep() {
        if (isAdmin && pm.isInteractive) dpm.lockNow()
    }

    @Suppress("DEPRECATION")
    fun wake() {
        if (!pm.isInteractive) {
            // Short wake lock that switches the screen on; the activity (turnScreenOn) keeps it on.
            pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
                "deskpanel:wake",
            ).acquire(5_000)
        }
        // Bring the panel to the front. Background activity starts need "display over other apps".
        if (canDrawOverlays || MainActivity.visible) {
            context.startActivity(
                Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT),
            )
        }
    }
}
