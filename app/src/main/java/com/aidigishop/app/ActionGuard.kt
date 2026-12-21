package com.aidigishop.app

import android.content.Context
import android.widget.Toast
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap

/**
 * Double-tap guard aur error guard.
 * - Har money/record action ki fixed key hoti hai. Jab tak wahi action chal raha ho, dobara tap ignore hota hai.
 *   Alag buttons (alag keys) aapas mein block nahi karte. Read-only refresh/reload par ye guard nahi lagta.
 * - Action mein koi exception aaye to app crash nahi hota; user ko message (Toast) dikhta hai.
 */
object ActionGuard {
    private val running: MutableSet<String> = ConcurrentHashMap.newKeySet<String>()

    @Volatile
    private var appContext: Context? = null

    fun init(context: Context) {
        appContext = context.applicationContext
    }

    fun launch(scope: CoroutineScope, key: String, block: suspend CoroutineScope.() -> Unit): Job? {
        if (!running.add(key)) return null
        val job = scope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                appContext?.let { Toast.makeText(it, "Kuch masla aaya: ${e.message ?: "unknown"}", Toast.LENGTH_LONG).show() }
            }
        }
        job.invokeOnCompletion { running.remove(key) }
        return job
    }
}
