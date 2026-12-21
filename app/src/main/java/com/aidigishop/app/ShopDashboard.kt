package com.aidigishop.app

/** Arithmetic behind the owner dashboard. Money is in paisa. No UI here. */
object ShopDashboard {

    /** Balance now = opening + money in - money out. */
    data class Account(val name: String, val opening: Long, val moneyIn: Long, val moneyOut: Long) {
        val balance: Long get() = opening + moneyIn - moneyOut
    }

    /** Balance left = load added - sold - used for packages. */
    data class NetworkWallet(val network: String, val loadAdded: Long, val sold: Long, val usedForPackages: Long) {
        val balanceLeft: Long get() = loadAdded - sold - usedForPackages
    }

    fun profit(salesPaisa: Long, costPaisa: Long, expensesPaisa: Long): Long = salesPaisa - costPaisa - expensesPaisa

    /** Stock value from (quantity, unit price in paisa) pairs. */
    fun stockValue(lines: List<Pair<Int, Long>>): Long = lines.sumOf { it.first.toLong() * it.second }

    /** Product names at or below the threshold, in the order given. */
    fun lowStock(items: List<Pair<String, Int>>, threshold: Int = 2): List<String> =
        items.filter { it.second <= threshold }.map { it.first }
}
