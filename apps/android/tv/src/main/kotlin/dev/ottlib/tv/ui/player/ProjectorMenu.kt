package dev.ottlib.tv.ui.player

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.RemoteException
import android.provider.Settings
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext

private const val HOME = "dev.projectortv.home"
private val panel = ComponentName(HOME, "$HOME.QuickPanelService")
private val checkService = ComponentName(HOME, "$HOME.PlaybackPanelService")

/**
 * GP01's cleaner can force-stop Projector Home even with Picture settings open.
 * Only react to loss of an already enabled panel during this playback. A normal
 * accessibility preference change does not leave the launcher force-stopped.
 */
@Composable
internal fun ProjectorMenu() {
    val context = LocalContext.current
    DisposableEffect(context) {
        val monitor = PanelMonitor(context)
        monitor.start()
        onDispose { monitor.close() }
    }
}

private class PanelMonitor(private val context: Context) : ServiceConnection {
    private val handler = Handler(Looper.getMainLooper())
    private val resolver = context.contentResolver
    private var enabled = false
    private var observing = false
    private var bound = false
    private val check = Runnable { checkStoppedHome() }
    private val disconnect = Runnable { unbind() }
    private val observer = object : ContentObserver(handler) {
        override fun onChange(selfChange: Boolean) {
            if (!observing) return
            val current = panelEnabled()
            if (enabled && !current) handler.postDelayed(check, 700L)
            enabled = current
        }
    }

    fun start() {
        try {
            context.packageManager.getServiceInfo(checkService, 0)
            resolver.registerContentObserver(Settings.Secure.getUriFor(SETTING), false, observer)
            observing = true
            enabled = panelEnabled()
        } catch (_: PackageManager.NameNotFoundException) {
            // Stock launcher or an older Projector Home.
        } catch (_: SecurityException) {
            // Vendor settings may be private.
        }
    }

    private fun panelEnabled(): Boolean = try {
        Settings.Secure.getString(resolver, SETTING)?.split(':')
            ?.any { ComponentName.unflattenFromString(it) == panel } == true
    } catch (_: SecurityException) {
        false
    }

    private fun checkStoppedHome() {
        if (!observing || enabled || panelEnabled()) return
        try {
            val pm = context.packageManager
            val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            if (pm.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName != HOME) return
            if (pm.getApplicationInfo(HOME, 0).flags and ApplicationInfo.FLAG_STOPPED == 0) return
            unbind()
            bound = context.bindService(Intent().setComponent(checkService), this, Context.BIND_AUTO_CREATE)
            if (bound) handler.postDelayed(disconnect, 7_000L)
        } catch (_: PackageManager.NameNotFoundException) {
            // Uninstalled during playback.
        } catch (_: SecurityException) {
            // No access to the optional integration.
        }
    }

    override fun onServiceConnected(name: ComponentName, service: IBinder) {
        if (!bound || name != checkService) return
        try {
            Messenger(service).send(Message.obtain(null, 1))
        } catch (_: RemoteException) {
            unbind()
        }
    }

    override fun onServiceDisconnected(name: ComponentName) = unbind()

    private fun unbind() {
        handler.removeCallbacks(disconnect)
        if (bound) context.unbindService(this)
        bound = false
    }

    fun close() {
        if (observing) resolver.unregisterContentObserver(observer)
        observing = false
        handler.removeCallbacks(check)
        unbind()
    }

    private companion object {
        const val SETTING = Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
    }
}
