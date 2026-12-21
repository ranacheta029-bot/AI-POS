package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Test

class OfflineAssistantTest {
    @Test fun normalizesUrduDigitsCaseAndSpaces() {
        assertEquals("12 aaj", OfflineAssistant.normalize("۱۲  AAJ"))
    }

    @Test fun detectsRomanUrduAndEnglishIntents() {
        assertEquals(OfflineAssistant.Intent.TODAY_SALES, OfflineAssistant.detectIntent("aaj ki sale kitni hai"))
        assertEquals(OfflineAssistant.Intent.UDHAAR, OfflineAssistant.detectIntent("udhaar kitna hai"))
        assertEquals(OfflineAssistant.Intent.PROFIT, OfflineAssistant.detectIntent("aaj ka munafa batao"))
        assertEquals(OfflineAssistant.Intent.LOW_STOCK, OfflineAssistant.detectIntent("low stock batao"))
        assertEquals(OfflineAssistant.Intent.DRAWER_CASH, OfflineAssistant.detectIntent("drawer mein cash kitna hai"))
        assertEquals(OfflineAssistant.Intent.UNKNOWN, OfflineAssistant.detectIntent("mausam kaisa hai"))
    }

    @Test fun extractsPhoneImeiCnicAmountAndTid() {
        val e = OfflineAssistant.extractEntities("Ali ka number 03001234567 IMEI 356938035643809 cnic 3520212345678 amount 2500 TID: ab12cd34")
        assertEquals("03001234567", e.phone)
        assertEquals("356938035643809", e.imei)
        assertEquals("3520212345678", e.cnic)
        assertEquals(2500L, e.amountRupees)
        assertEquals("ab12cd34", e.tid)
    }

    @Test fun searchPrefersExactThenPrefixThenContains() {
        assertEquals(100, OfflineAssistant.searchScore("Nokia 105", listOf("nokia 105")))
        assertEquals(80, OfflineAssistant.searchScore("nok", listOf("Nokia 105")))
        assertEquals(60, OfflineAssistant.searchScore("105", listOf("Nokia 105")))
        assertEquals(40, OfflineAssistant.searchScore("105 nokia", listOf("Nokia 105")))
        assertEquals(0, OfflineAssistant.searchScore("samsung", listOf("Nokia 105")))
    }

    @Test fun usageRankerPromotesFrequentAndRecentItems() {
        val r = OfflineAssistant.UsageRanker(halfLifeMillis = 1000L)
        r.record("A", 0L); r.record("A", 0L); r.record("B", 0L)
        assertEquals(listOf("A", "B", "C"), r.rank(listOf("C", "B", "A"), 0L))
        r.record("C", 5000L); r.record("C", 5000L); r.record("C", 5000L)
        assertEquals("C", r.rank(listOf("A", "B", "C"), 5000L).first())
    }

    @Test fun formatsRupees() {
        assertEquals("Rs 1,234.50", OfflineAssistant.rupees(123450L))
        assertEquals("Rs 0.05", OfflineAssistant.rupees(5L))
        assertEquals("Rs 1,000,000.00", OfflineAssistant.rupees(100000000L))
        assertEquals("-Rs 2.00", OfflineAssistant.rupees(-200L))
    }
}
