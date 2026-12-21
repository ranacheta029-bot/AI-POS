package com.aidigishop.app

/** DigiKhata-style customer ledger math. Money is in paisa. Days are whole day numbers (for example epoch days). */
object LedgerMath {

    enum class Kind { UDHAAR, PAYMENT }

    data class Entry(val customer: String, val kind: Kind, val paisa: Long, val day: Long)

    data class Balance(val customer: String, val owed: Long, val lastDay: Long)

    /** Balance per customer: udhaar adds, payment subtracts. Biggest debtor first. */
    fun balances(entries: List<Entry>): List<Balance> =
        entries.groupBy { it.customer.trim().lowercase() }
            .map { (name, rows) ->
                val owed = rows.sumOf { if (it.kind == Kind.UDHAAR) it.paisa else -it.paisa }
                Balance(name, owed, rows.maxOf { it.day })
            }
            .sortedByDescending { it.owed }

    fun totalOwed(entries: List<Entry>): Long = balances(entries).filter { it.owed > 0 }.sumOf { it.owed }

    /** Customers who still owe money and have been quiet for at least minDays days. */
    fun reminderDue(entries: List<Entry>, today: Long, minDays: Long = 7): List<Balance> =
        balances(entries).filter { it.owed > 0 && today - it.lastDay >= minDays }
}
