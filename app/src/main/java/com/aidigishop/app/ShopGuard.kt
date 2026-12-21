package com.aidigishop.app

import java.security.MessageDigest

/**
 * Shop guard: tamper-evident audit log and loss alerts. Pure Kotlin and offline.
 * It only flags problems for the owner. It never changes money, stock or records by itself.
 */
object ShopGuard {

    enum class Severity { LOW, MEDIUM, HIGH }

    data class AuditEntry(val time: Long, val actor: String, val action: String, val details: String, val hash: String)

    data class Alert(val severity: Severity, val message: String)

    /** What the app counts for one day. Money is in paisa. */
    data class DayFacts(
        val drawerExpected: Long = 0L,
        val drawerCounted: Long = 0L,
        val voidCount: Int = 0,
        val discountOver20Count: Int = 0,
        val saleBelowCostCount: Int = 0,
        val stockMismatchItems: Int = 0,
        val failedPinAttempts: Int = 0,
        val entriesOutsideHours: Int = 0
    )

    private const val GENESIS = "GENESIS"
    private const val DRAWER_TOLERANCE_PAISA = 10000L

    private fun hashOf(prev: String, time: Long, actor: String, action: String, details: String): String {
        // Length-prefixed fields, so "a|b"+"c" can never collide with "a"+"b|c".
        val text = listOf(prev, time.toString(), actor, action, details).joinToString("") { "${it.length}:$it" }
        return MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }

    /** Adds an event. Each hash includes the previous hash, so editing or deleting history breaks the chain. */
    fun append(log: List<AuditEntry>, time: Long, actor: String, action: String, details: String): List<AuditEntry> {
        val prev = log.lastOrNull()?.hash ?: GENESIS
        return log + AuditEntry(time, actor, action, details, hashOf(prev, time, actor, action, details))
    }

    /** Index of the first entry whose link is broken, or -1 when the chain is intact. */
    fun firstTamperedIndex(log: List<AuditEntry>): Int {
        var prev = GENESIS
        for ((i, e) in log.withIndex()) {
            if (hashOf(prev, e.time, e.actor, e.action, e.details) != e.hash) return i
            prev = e.hash
        }
        return -1
    }

    fun dayAlerts(f: DayFacts): List<Alert> {
        val out = mutableListOf<Alert>()
        val gap = f.drawerCounted - f.drawerExpected
        if (Math.abs(gap) > DRAWER_TOLERANCE_PAISA) {
            val way = if (gap < 0) "kam" else "zyada"
            out += Alert(Severity.HIGH, "Drawer mein ${OfflineAssistant.rupees(Math.abs(gap))} $way hai.")
        }
        if (f.saleBelowCostCount > 0) out += Alert(Severity.HIGH, "${f.saleBelowCostCount} sale cost se neeche hui.")
        if (f.stockMismatchItems > 0) out += Alert(Severity.HIGH, "${f.stockMismatchItems} item ka stock record se nahi milta.")
        if (f.failedPinAttempts >= 3) out += Alert(Severity.HIGH, "PIN ki ${f.failedPinAttempts} ghalat koshishein.")
        if (f.voidCount > 3) out += Alert(Severity.MEDIUM, "Aaj ${f.voidCount} sales void hui.")
        if (f.discountOver20Count > 0) out += Alert(Severity.MEDIUM, "${f.discountOver20Count} sales mein 20% se zyada discount.")
        if (f.entriesOutsideHours > 0) out += Alert(Severity.LOW, "Dukan ke waqt ke bahar ${f.entriesOutsideHours} entries.")
        return out.sortedByDescending { it.severity }
    }
}
