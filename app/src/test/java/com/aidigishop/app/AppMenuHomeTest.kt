package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppMenuHomeTest {
    private val owner = Permissions.Role.OWNER
    private val staff = Permissions.Role.EMPLOYEE

    @Test fun homeShowsOnlyNineImportantTilesForBothRoles() {
        assertEquals(9, AppMenu.homeTiles(owner).size)
        assertEquals(9, AppMenu.homeTiles(staff).size)
    }

    @Test fun everythingElseGoesUnderMore() {
        assertEquals(12, AppMenu.moreItems(staff).size)
        assertEquals(35, AppMenu.moreItems(owner).size)
        val homeLabels = AppMenu.homeTiles(owner).map { it.label }
        assertTrue(AppMenu.moreItems(owner).none { it.label in homeLabels })
    }

    @Test fun settingsAndDashboardAreNotInTilesOrMore() {
        val labels = (AppMenu.homeTiles(owner) + AppMenu.moreItems(owner)).map { it.label }
        assertFalse(labels.contains("Settings"))
        assertFalse(labels.contains("Dashboard"))
    }
}
