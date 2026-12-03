package org.vmn.mesh

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * Native Android SQLite helper for offline-first message queue persistence.
 */
class VmnOfflineDbHelper(context: Context) :
    SQLiteOpenHelper(context, "vmn_offline.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS offline_messages (
                message_id TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL,
                sender_vmn_id TEXT NOT NULL,
                recipient_vmn_id TEXT NOT NULL,
                encrypted_payload TEXT NOT NULL,
                status TEXT NOT NULL,
                transport TEXT NOT NULL,
                retry_count INTEGER DEFAULT 0,
                created_at TEXT NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS offline_messages")
        onCreate(db)
    }

    fun upsertMessage(
        messageId: String,
        conversationId: String,
        senderVmnId: String,
        recipientVmnId: String,
        encryptedPayload: String,
        status: String,
        transport: String,
        createdAt: String
    ) {
        val values = ContentValues().apply {
            put("message_id", messageId)
            put("conversation_id", conversationId)
            put("sender_vmn_id", senderVmnId)
            put("recipient_vmn_id", recipientVmnId)
            put("encrypted_payload", encryptedPayload)
            put("status", status)
            put("transport", transport)
            put("created_at", createdAt)
        }
        writableDatabase.insertWithOnConflict(
            "offline_messages",
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }
}

