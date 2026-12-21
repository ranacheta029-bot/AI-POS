package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Test

class LedgerMathTest {
    private val rows = listOf(
        LedgerMath.Entry("Ali", LedgerMath.Kind.UDHAAR, 50_000L, 1L),
        LedgerMath.Entry("ali ", LedgerMath.Kind.PAYMENT, 30_000L, 3L),
        LedgerMath.Entry("Sara", LedgerMath.Kind.UDHAAR, 10_000L, 2L)
    )

    @Test fun balancesNetUdhaarAgainstPaymentsAndSortBiggestFirst() {
        val b = LedgerMath.balances(rows)
        assertEquals(listOf("ali", "sara"), b.map { it.customer })
        assertEquals(20_000L, b[0].owed)
        assertEquals(10_000L, b[1].owed)
    }

    @Test fun totalIgnoresCustomersWhoOverpaid() {
        val more = rows + LedgerMath.Entry("Bilal", LedgerMath.Kind.PAYMENT, 5_000L, 4L)
        assertEquals(30_000L, LedgerMath.totalOwed(more))
    }

    @Test fun remindersListQuietDebtorsOnly() {
        assertEquals(listOf("ali", "sara"), LedgerMath.reminderDue(rows, 10L).map { it.customer })
        assertEquals(listOf("sara"), LedgerMath.reminderDue(rows, 9L).map { it.customer })
    }
}
