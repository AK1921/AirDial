package org.vmn.mesh

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.firebase.messaging.FirebaseMessaging

@CapacitorPlugin(name = "VmnCall")
class VmnCallPlugin : Plugin() {

    companion object {
        const val CHANNEL_CALLS = "vmn_calls"
        const val CHANNEL_MESSAGES = "vmn_messages"
        const val INCOMING_CALL_NOTIF_ID = 4101
        private var activeRingtone: Ringtone? = null

        fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

                val callChannel = NotificationChannel(
                    CHANNEL_CALLS,
                    "VMN Incoming & Active Calls",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "High-priority ringtone and call notifications"
                    setSound(
                        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    enableVibration(true)
                }

                val msgChannel = NotificationChannel(
                    CHANNEL_MESSAGES,
                    "VMN Messages",
                    NotificationManager.IMPORTANCE_DEFAULT
                ).apply {
                    description = "New VMN message alerts"
                }

                nm.createNotificationChannel(callChannel)
                nm.createNotificationChannel(msgChannel)
            }
        }

        fun showIncomingCallNotification(
            context: Context,
            callId: String,
            callerName: String,
            callerVmnId: String,
            callType: String
        ) {
            ensureChannels(context)
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

            val fullScreenIntent = Intent(context, VmnIncomingCallActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("callId", callId)
                putExtra("callerName", callerName)
                putExtra("callerVmnId", callerVmnId)
                putExtra("callType", callType)
            }
            val fullScreenPending = PendingIntent.getActivity(
                context,
                callId.hashCode(),
                fullScreenIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val acceptIntent = Intent(context, MainActivity::class.java).apply {
                action = "VMN_ACCEPT_CALL"
                putExtra("callId", callId)
            }
            val acceptPending = PendingIntent.getActivity(
                context,
                (callId + "_acc").hashCode(),
                acceptIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val rejectIntent = Intent(context, VmnCallService::class.java).apply {
                action = VmnCallService.ACTION_REJECT
                putExtra("callId", callId)
            }
            val rejectPending = PendingIntent.getService(
                context,
                (callId + "_rej").hashCode(),
                rejectIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val caller = Person.Builder().setName("$callerName ($callerVmnId)").build()
            val callStyle = NotificationCompat.CallStyle.forIncomingCall(
                caller,
                rejectPending,
                acceptPending
            ).setIsVideo(callType == "video")

            val notification = NotificationCompat.Builder(context, CHANNEL_CALLS)
                .setSmallIcon(android.R.drawable.sym_call_incoming)
                .setContentTitle("Incoming VMN $callType call")
                .setContentText("$callerName ($callerVmnId)")
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setFullScreenIntent(fullScreenPending, true)
                .setStyle(callStyle)
                .setOngoing(true)
                .build()

            nm.notify(INCOMING_CALL_NOTIF_ID, notification)
        }
    }

    override fun load() {
        ensureChannels(context)
    }

    @PluginMethod
    fun showIncomingCall(call: PluginCall) {
        val callId = call.getString("callId") ?: ""
        val callerName = call.getString("callerName") ?: "Unknown"
        val callerVmnId = call.getString("callerVmnId") ?: ""
        val callType = call.getString("callType") ?: "audio"

        showIncomingCallNotification(context, callId, callerName, callerVmnId, callType)
        startRingtoneAndVibrate()
        call.resolve()
    }

    @PluginMethod
    fun endNativeCall(call: PluginCall) {
        stopRingtoneAndVibrate()
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(INCOMING_CALL_NOTIF_ID)
        context.stopService(Intent(context, VmnCallService::class.java))
        call.resolve()
    }

    @PluginMethod
    fun getFcmToken(call: PluginCall) {
        try {
            FirebaseMessaging.getInstance().token
                .addOnSuccessListener { token ->
                    val ret = JSObject()
                    ret.put("token", token ?: "")
                    call.resolve(ret)
                }
                .addOnFailureListener {
                    val ret = JSObject()
                    ret.put("token", "")
                    call.resolve(ret)
                }
        } catch (_: Exception) {
            val ret = JSObject()
            ret.put("token", "")
            call.resolve(ret)
        }
    }

    private fun startRingtoneAndVibrate() {
        try {
            val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                am.requestAudioFocus(
                    AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).build()
                )
            }
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            activeRingtone?.stop()
            activeRingtone = RingtoneManager.getRingtone(context, uri)
            activeRingtone?.play()

            val pattern = longArrayOf(0, 400, 200, 400)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator.vibrate(VibrationEffect.createWaveform(pattern, 0))
            } else {
                @Suppress("DEPRECATION")
                val v = context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                @Suppress("DEPRECATION")
                v.vibrate(pattern, 0)
            }
        } catch (_: Exception) {
            // Audio/vibration permission or hardware unavailable
        }
    }

    private fun stopRingtoneAndVibrate() {
        try {
            activeRingtone?.stop()
            activeRingtone = null
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator.cancel()
            } else {
                @Suppress("DEPRECATION")
                val v = context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                v.cancel()
            }
        } catch (_: Exception) {
        }
    }
}

