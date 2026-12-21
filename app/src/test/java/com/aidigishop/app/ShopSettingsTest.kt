package com.aidigishop.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShopSettingsTest {
    private val ok = ShopSettings.Settings(shopName = "Abdullah Mobile Hub", easypaisaNumber = "03001234567", jazzcashNumber = "03211234567")

    @Test fun goodSettingsHaveNoProblems() {
        assertTrue(ShopSettings.problems(ok).isEmpty())
        assertTrue(ShopSettings.problems(ok.copy(wallpaperColor = "#10233F")).isEmpty())
    }

    @Test fun badNameLockColourAndNumbersAreCaught() {
        assertFalse(ShopSettings.problems(ok.copy(shopName = " ")).isEmpty())
        assertFalse(ShopSettings.problems(ok.copy(autoLockMinutes = 0)).isEmpty())
        assertFalse(ShopSettings.problems(ok.copy(autoLockMinutes = 31)).isEmpty())
        assertFalse(ShopSettings.problems(ok.copy(wallpaperColor = "blue")).isEmpty())
        assertFalse(ShopSettings.problems(ok.copy(easypaisaNumber = "0300123")).isEmpty())
    }

    @Test fun backupLivesInsideSettings() {
        assertTrue(ShopSettings.SECTIONS.contains("Backup & Restore"))
    }
}
