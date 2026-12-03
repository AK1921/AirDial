package org.vmn.mesh

import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import androidx.core.app.NotificationCompat

class VmnCallService : Service() {

    companion object {
        const val ACTION_START_ACTIVE = "org.vmn.mesh.START_ACTIVE_CALL"
        const val ACTION_REJECT = "org.vmn.mesh.REJECT_CALL"
        const val ACTION_HANGUP = "org.vmn.mesh.HANGUP_CALL"
        const val ACTIVE_CALL_NOTIF_ID = 4102
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        val callId = intent?.getStringExtra("callId") ?: ""
        val peerName = intent?.getStringExtra("peerName") ?: "VMN Peer"

        when (action) {
            ACTION_REJECT, ACTION_HANGUP -> {
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.cancel(VmnCallPlugin.INCOMING_CALL_NOTIF_ID)
                nm.cancel(ACTIVE_CALL_NOTIF_ID)
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
            ACTION_START_ACTIVE -> {
                VmnCallPlugin.ensureChannels(this)
                val hangupIntent = Intent(this, VmnCallService::class.java).apply {
                    this.action = ACTION_HANGUP
                    putExtra("callId", callId)
                }
                val hangupPending = PendingIntent.getService(
                    this,
                    callId.hashCode(),
                    hangupIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )

                val notif = NotificationCompat.Builder(this, VmnCallPlugin.CHANNEL_CALLS)
                    .setSmallIcon(android.R.drawable.stat_sys_phone_call)
                    .setContentTitle("VMN Call Active")
                    .setContentText("Connected with $peerName")
                    .setOngoing(true)
                    .addAction(android.R.drawable.ic_menu_close_clear_cancel, "End Call", hangupPending)
                    .build()

                startForeground(ACTIVE_CALL_NOTIF_ID, notif)
            }
        }

        return START_NOT_STICKY
    }
}

