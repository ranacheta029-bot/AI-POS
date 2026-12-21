package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Test

class AppThemeTest {
    @Test fun everyColourIsFullyOpaque() {
        listOf(AppTheme.SIDEBAR, AppTheme.PAGE_BG, AppTheme.CARD, AppTheme.ACCENT, AppTheme.GOOD, AppTheme.BAD, AppTheme.INK)
            .forEach { assertEquals(0xFFL, it ushr 24) }
    }
}
