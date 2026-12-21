package com.aidigishop.app

import java.math.BigDecimal
import java.math.RoundingMode

/**
 * Business brain. Reads owner commands in Roman Urdu, Urdu and English, turns them into
 * actions that need owner confirmation, and answers reports from a snapshot the app supplies.
 * Pure Kotlin and offline. It never writes to the database itself.
 */
object BusinessBrain {

    enum class Role { OWNER, EMPLOYEE }

    sealed class Action {
        data class AddUdhaar(val customer: String, val paisa: Long) : Action()
        data class RecordPayment(val customer: String, val paisa: Long) : Action()
        data class AddExpense(val reason: String, val paisa: Long) : Action()
        data class Restock(val product: String, val qty: Int) : Action()
        data class Report(val kind: OfflineAssistant.Intent) : Action()
        data class NotUnderstood(val text: String) : Action()
    }

    /** Figures the app reads from the database and passes in. Money is in paisa. */
    data class Snapshot(
        val todaySalesPaisa: Long,
        val todayCostPaisa: Long,
        val todayExpensesPaisa: Long,
        val udhaarPaisa: Long,
        val drawerPaisa: Long,
        val lowStock: List<Pair<String, Int>>
    )

    private val fillers = setOf(
        "ko", "ka", "ki", "ke", "se", "ne", "mein", "me", "hai", "hain", "kitna", "kitni", "do", "dedo", "diya",
        "likh", "likho", "udhaar", "udhar", "credit", "wapas", "wapis", "mile", "mili", "kharcha", "expense",
        "bill", "payment", "stock", "add", "aya", "aaya", "bhar", "batao", "rs", "rupay", "rupees",
        "hazar", "hazaar", "k"
    )

    /** "500", "2.5", "1.5k", "2 hazar" to paisa. Null when the words hold no amount. */
    fun amountIn(words: List<String>): Long? {
        for ((i, w) in words.withIndex()) {
            if (!Regex("\\d+(\\.\\d{1,2})?k?").matches(w)) continue
            return runCatching {
                var rupees = BigDecimal(w.removeSuffix("k"))
                if (w.endsWith("k")) rupees = rupees.multiply(BigDecimal(1000))
                val next = words.getOrNull(i + 1)
                if (next == "hazar" || next == "hazaar") rupees = rupees.multiply(BigDecimal(1000))
                rupees.multiply(BigDecimal(100)).setScale(0, RoundingMode.HALF_UP).longValueExact()
            }.getOrNull()
        }
        return null
    }

    fun plan(text: String): Action {
        val t = OfflineAssistant.normalize(text)
        val words = t.split(' ').filter { it.isNotEmpty() }
        val amount = amountIn(words)
        val qty = words.firstOrNull { w -> w.all { it.isDigit() } }?.toIntOrNull()
        val name = words.filter { w -> w.all { it.isLetter() } && w !in fillers }.joinToString(" ")
        fun has(vararg keys: String) = keys.any { t.contains(it) }
        return when {
            has("wapas", "wapis", "mile", "mili", "jama") && amount != null && name.isNotBlank() ->
                Action.RecordPayment(name, amount)
            has("kharcha", "expense") && amount != null && name.isNotBlank() ->
                Action.AddExpense(name, amount)
            has("udhaar", "udhar", "credit") && amount != null && name.isNotBlank() ->
                Action.AddUdhaar(name, amount)
            has("stock") && has("add", "aya", "aaya", "bhar") && qty != null && name.isNotBlank() ->
                Action.Restock(name, qty)
            else -> {
                val intent = OfflineAssistant.detectIntent(t)
                if (intent == OfflineAssistant.Intent.UNKNOWN) Action.NotUnderstood(text) else Action.Report(intent)
            }
        }
    }

    fun needsConfirmation(a: Action): Boolean =
        a is Action.AddUdhaar || a is Action.RecordPayment || a is Action.AddExpense || a is Action.Restock

    /** Employees can read reports; only the owner can change money or stock. */
    fun allowed(role: Role, a: Action): Boolean = !needsConfirmation(a) || role == Role.OWNER

    fun describe(a: Action): String = when (a) {
        is Action.AddUdhaar -> "${a.customer} ka udhaar ${OfflineAssistant.rupees(a.paisa)} likha jaye? Confirm karein."
        is Action.RecordPayment -> "${a.customer} se ${OfflineAssistant.rupees(a.paisa)} wapas mile? Confirm karein."
        is Action.AddExpense -> "Kharcha '${a.reason}' ${OfflineAssistant.rupees(a.paisa)} darj karein? Confirm karein."
        is Action.Restock -> "${a.product} ka stock ${a.qty} barhaayein? Confirm karein."
        is Action.Report -> "Report dikhayein."
        is Action.NotUnderstood -> "Samajh nahi aaya. Misal: 'Ali ko 500 udhaar likh do' ya 'aaj ki sale kitni hai'."
    }

    fun answer(kind: OfflineAssistant.Intent, s: Snapshot): String {
        val profit = s.todaySalesPaisa - s.todayCostPaisa - s.todayExpensesPaisa
        return when (kind) {
            OfflineAssistant.Intent.TODAY_SALES -> "Aaj ki sale: ${OfflineAssistant.rupees(s.todaySalesPaisa)}"
            OfflineAssistant.Intent.PROFIT -> "Aaj ka profit: ${OfflineAssistant.rupees(profit)}"
            OfflineAssistant.Intent.UDHAAR -> "Kul udhaar: ${OfflineAssistant.rupees(s.udhaarPaisa)}"
            OfflineAssistant.Intent.DRAWER_CASH -> "Drawer mein cash: ${OfflineAssistant.rupees(s.drawerPaisa)}"
            OfflineAssistant.Intent.LOW_STOCK ->
                if (s.lowStock.isEmpty()) "Low stock koi item nahi."
                else "Low stock: " + s.lowStock.joinToString(", ") { "${it.first} (${it.second})" }
            OfflineAssistant.Intent.DAILY_SUMMARY, OfflineAssistant.Intent.UNKNOWN -> listOf(
                "Aaj ki sale: ${OfflineAssistant.rupees(s.todaySalesPaisa)}",
                "Aaj ka profit: ${OfflineAssistant.rupees(profit)}",
                "Drawer mein cash: ${OfflineAssistant.rupees(s.drawerPaisa)}",
                "Kul udhaar: ${OfflineAssistant.rupees(s.udhaarPaisa)}",
                "Low stock items: ${s.lowStock.size}"
            ).joinToString("\n")
        }
    }
}
