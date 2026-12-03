package org.vmn.mesh

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Foreground service keeping nearby Bluetooth / Wi-Fi Direct sessions alive
 * when the app is backgrounded on Android 10+.
 */
class VmnNearbyService : Service() {

    companion object {
        const val CHANNEL_NEARBY = "vmn_nearby"
        const val NOTIF_ID = 4201
        const val ACTION_START = "VMN_NEARBY_START"
        const val ACTION_STOP = "VMN_NEARBY_STOP"

        fun start(context: Context) {
            val intent = Intent(context, VmnNearbyService::class.java).apply {
                action = ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, VmnNearbyService::class.java))
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_NEARBY) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_NEARBY,
                        "AirDial Nearby Mesh",
                        NotificationManager.IMPORTANCE_LOW
                    )
                )
            }
        }

        val notif = NotificationCompat.Builder(this, CHANNEL_NEARBY)
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setContentTitle("AirDial Nearby Active")
            .setContentText("Bluetooth / Wi-Fi Direct session running in background")
            .setOngoing(true)
            .build()

        startForeground(NOTIF_ID, notif)
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null
}

