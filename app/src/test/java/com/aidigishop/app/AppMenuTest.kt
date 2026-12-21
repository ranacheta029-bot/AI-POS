package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AppMenuTest {
    @Test fun ownerSeesAllFortySevenItemsFromTheScreenshots() {
        assertEquals(47, AppMenu.visible(Permissions.Role.OWNER).size)
    }

    @Test fun staffSeesTwentyTwoSalesAndDigitalItemsOnly() {
        val staff = AppMenu.visible(Permissions.Role.EMPLOYEE)
        assertEquals(22, staff.size)
        assertTrue(staff.none { it.ownerOnly })
        assertEquals("Home", staff.first().label)
        assertTrue(staff.none { it.label == "Dashboard" || it.label == "Settings" })
    }

    @Test fun ownerOnlySectionsAreTheTopBusinessWorkspaceAndAdmin() {
        assertTrue(AppMenu.ALL.filter { it.ownerOnly }.none { it.section == "Sales counter" || it.section == "Digital services" })
    }
}
