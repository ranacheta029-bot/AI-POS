package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BusinessBrainTest {
    private val snap = BusinessBrain.Snapshot(
        todaySalesPaisa = 500000L, todayCostPaisa = 300000L, todayExpensesPaisa = 50000L,
        udhaarPaisa = 120000L, drawerPaisa = 80000L, lowStock = listOf("cement" to 1)
    )

    @Test fun parsesUdhaarPaymentExpenseAndRestock() {
        assertEquals(BusinessBrain.Action.AddUdhaar("ali", 50000L), BusinessBrain.plan("Ali ko 500 udhaar likh do"))
        assertEquals(BusinessBrain.Action.RecordPayment("ali", 30000L), BusinessBrain.plan("ali se 300 wapas mile"))
        assertEquals(BusinessBrain.Action.AddExpense("bijli", 200000L), BusinessBrain.plan("bijli ka bill 2000 kharcha"))
        assertEquals(BusinessBrain.Action.Restock("cement", 20), BusinessBrain.plan("cement 20 stock add"))
        assertTrue(BusinessBrain.describe(BusinessBrain.Action.AddUdhaar("ali", 50000L)).contains("Rs 500.00"))
    }

    @Test fun parsesHazarAndKMultipliers() {
        assertEquals(BusinessBrain.Action.AddUdhaar("ahmed", 200000L), BusinessBrain.plan("2 hazar udhaar ahmed ko"))
        assertEquals(150000L, BusinessBrain.amountIn(listOf("1.5k")))
    }

    @Test fun parsesReportsAndUnknownText() {
        assertEquals(BusinessBrain.Action.Report(OfflineAssistant.Intent.TODAY_SALES), BusinessBrain.plan("aaj ki sale kitni hai"))
        assertEquals(BusinessBrain.Action.Report(OfflineAssistant.Intent.LOW_STOCK), BusinessBrain.plan("low stock batao"))
        assertTrue(BusinessBrain.plan("mausam kaisa hai") is BusinessBrain.Action.NotUnderstood)
    }

    @Test fun employeesCannotChangeMoneyOrStock() {
        assertFalse(BusinessBrain.allowed(BusinessBrain.Role.EMPLOYEE, BusinessBrain.Action.AddUdhaar("ali", 50000L)))
        assertTrue(BusinessBrain.allowed(BusinessBrain.Role.EMPLOYEE, BusinessBrain.Action.Report(OfflineAssistant.Intent.PROFIT)))
        assertTrue(BusinessBrain.allowed(BusinessBrain.Role.OWNER, BusinessBrain.Action.Restock("cement", 5)))
        assertTrue(BusinessBrain.needsConfirmation(BusinessBrain.Action.RecordPayment("ali", 100L)))
    }

    @Test fun answersReportsFromSnapshot() {
        assertEquals("Aaj ka profit: Rs 1,500.00", BusinessBrain.answer(OfflineAssistant.Intent.PROFIT, snap))
        assertEquals("Aaj ki sale: Rs 5,000.00", BusinessBrain.answer(OfflineAssistant.Intent.TODAY_SALES, snap))
        assertEquals("Kul udhaar: Rs 1,200.00", BusinessBrain.answer(OfflineAssistant.Intent.UDHAAR, snap))
        assertEquals("Drawer mein cash: Rs 800.00", BusinessBrain.answer(OfflineAssistant.Intent.DRAWER_CASH, snap))
        assertEquals("Low stock: cement (1)", BusinessBrain.answer(OfflineAssistant.Intent.LOW_STOCK, snap))
    }
}
