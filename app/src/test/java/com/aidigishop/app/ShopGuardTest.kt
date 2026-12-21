package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ShopGuardTest {
    private fun sampleLog(): List<ShopGuard.AuditEntry> {
        var log = emptyList<ShopGuard.AuditEntry>()
        log = ShopGuard.append(log, 1L, "owner", "SALE", "Rs 500")
        log = ShopGuard.append(log, 2L, "employee", "UDHAAR", "Ali Rs 300")
        log = ShopGuard.append(log, 3L, "owner", "PAYMENT", "Ali Rs 300")
        return log
    }

    @Test fun intactChainPasses() {
        assertEquals(-1, ShopGuard.firstTamperedIndex(sampleLog()))
    }

    @Test fun editedEntryIsDetected() {
        val log = sampleLog().toMutableList()
        log[1] = log[1].copy(details = "Ali Rs 3000")
        assertEquals(1, ShopGuard.firstTamperedIndex(log))
    }

    @Test fun deletedEntryIsDetected() {
        val log = sampleLog().toMutableList()
        log.removeAt(1)
        assertEquals(1, ShopGuard.firstTamperedIndex(log))
    }

    @Test fun cleanDayHasNoAlerts() {
        assertTrue(ShopGuard.dayAlerts(ShopGuard.DayFacts()).isEmpty())
    }

    @Test fun drawerShortageIsHighAndSortedFirst() {
        val alerts = ShopGuard.dayAlerts(ShopGuard.DayFacts(drawerExpected = 100000L, drawerCounted = 80000L, voidCount = 5))
        assertEquals(ShopGuard.Severity.HIGH, alerts.first().severity)
        assertTrue(alerts.first().message.contains("Rs 200.00 kam"))
        assertEquals(ShopGuard.Severity.MEDIUM, alerts[1].severity)
    }

    @Test fun repeatedPinFailuresAreHigh() {
        val alerts = ShopGuard.dayAlerts(ShopGuard.DayFacts(failedPinAttempts = 3))
        assertEquals(ShopGuard.Severity.HIGH, alerts.single().severity)
    }
}
