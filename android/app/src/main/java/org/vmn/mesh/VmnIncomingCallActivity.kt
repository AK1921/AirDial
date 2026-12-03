package org.vmn.mesh

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class VmnIncomingCallActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }

        val callId = intent.getStringExtra("callId") ?: ""
        val callerName = intent.getStringExtra("callerName") ?: "Unknown"
        val callerVmnId = intent.getStringExtra("callerVmnId") ?: ""
        val callType = intent.getStringExtra("callType") ?: "audio"

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#090D16"))
            setPadding(48, 64, 48, 64)
        }

        val label = TextView(this).apply {
            text = "INCOMING VMN ${callType.uppercase()} CALL"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 13f
            gravity = Gravity.CENTER
        }

        val nameView = TextView(this).apply {
            text = callerName
            setTextColor(Color.WHITE)
            textSize = 28f
            gravity = Gravity.CENTER
            setPadding(0, 24, 0, 8)
        }

        val idView = TextView(this).apply {
            text = callerVmnId
            setTextColor(Color.parseColor("#60A5FA"))
            textSize = 15f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 64)
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }

        val rejectBtn = Button(this).apply {
            text = "Reject"
            setBackgroundColor(Color.parseColor("#DC2626"))
            setTextColor(Color.WHITE)
            setOnClickListener {
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.cancel(VmnCallPlugin.INCOMING_CALL_NOTIF_ID)
                finish()
            }
        }

        val acceptBtn = Button(this).apply {
            text = "Accept"
            setBackgroundColor(Color.parseColor("#16A34A"))
            setTextColor(Color.WHITE)
            setOnClickListener {
                val mainIntent = Intent(this@VmnIncomingCallActivity, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    action = "VMN_ACCEPT_CALL"
                    putExtra("callId", callId)
                }
                startActivity(mainIntent)
                finish()
            }
        }

        btnRow.addView(rejectBtn)
        btnRow.addView(acceptBtn)

        root.addView(label)
        root.addView(nameView)
        root.addView(idView)
        root.addView(btnRow)
        setContentView(root)
    }
}

