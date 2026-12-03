package org.vmn.mesh

import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Handles high-priority FCM wake-up payloads when the app is backgrounded or its process
 * has been removed by the OS. Note: Android OEM battery savers or user force-stop will
 * still prevent delivery until the user manually reopens the app.
 */
class VmnFirebaseMessagingService : FirebaseMessagingService() {

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        val data = remoteMessage.data
        val kind = data["kind"] ?: return

        when (kind) {
            "incoming_call" -> {
                val callId = data["callId"] ?: return
                val callerName = data["callerName"] ?: "VMN Caller"
                val callerVmnId = data["callerVmnId"] ?: ""
                val callType = data["callType"] ?: "audio"
                VmnCallPlugin.showIncomingCallNotification(
                    applicationContext,
                    callId,
                    callerName,
                    callerVmnId,
                    callType
                )
            }
            "new_message" -> {
                VmnCallPlugin.ensureChannels(applicationContext)
                val title = data["title"] ?: "New VMN Message"
                val body = data["body"] ?: "You have a new message"
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                val notif = NotificationCompat.Builder(applicationContext, VmnCallPlugin.CHANNEL_MESSAGES)
                    .setSmallIcon(android.R.drawable.sym_action_chat)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setAutoCancel(true)
                    .build()
                nm.notify((data["messageId"] ?: System.currentTimeMillis().toString()).hashCode(), notif)
            }
        }
    }
}

