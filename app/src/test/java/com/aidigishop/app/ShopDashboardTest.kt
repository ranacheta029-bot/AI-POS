package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Test

class ShopDashboardTest {
    @Test fun telenorWalletMatchesTheScreenshot() {
        // Screenshot: Telenor load added Rs 10,000, sold Rs 120, balance left Rs 9,880
        assertEquals(988_000L, ShopDashboard.NetworkWallet("Telenor", 1_000_000L, 12_000L, 0L).balanceLeft)
    }

    @Test fun accountBalanceIsOpeningPlusInMinusOut() {
        assertEquals(130_000L, ShopDashboard.Account("JazzCash", 100_000L, 50_000L, 20_000L).balance)
    }

    @Test fun profitIsSalesMinusCostMinusExpenses() {
        assertEquals(150_000L, ShopDashboard.profit(500_000L, 300_000L, 50_000L))
    }

    @Test fun stockValueMultipliesQuantityByPrice() {
        assertEquals(130_000L, ShopDashboard.stockValue(listOf(2 to 50_000L, 3 to 10_000L)))
    }

    @Test fun lowStockListsOnlyItemsAtOrBelowThreshold() {
        assertEquals(listOf("Cement"), ShopDashboard.lowStock(listOf("Cement" to 1, "Tiles" to 40)))
    }
}
