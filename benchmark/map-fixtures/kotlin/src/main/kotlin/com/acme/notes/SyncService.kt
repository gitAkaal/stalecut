package com.acme.notes

import android.app.Service
import android.content.Intent

class SyncService : Service() {
    override fun onBind(intent: Intent?) = null
}
