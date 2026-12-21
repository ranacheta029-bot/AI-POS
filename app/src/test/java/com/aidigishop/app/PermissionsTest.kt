package com.aidigishop.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PermissionsTest {
    private val owner = Permissions.Role.OWNER
    private val staff = Permissions.Role.EMPLOYEE

    @Test fun ownerCanDoEverything() {
        Permissions.Perm.values().forEach { assertTrue(Permissions.can(owner, it)) }
    }

    @Test fun employeeSellsSearchesAndReadsOnly() {
        listOf(Permissions.Perm.VIEW_DASHBOARD, Permissions.Perm.MAKE_SALE, Permissions.Perm.PRINT_RECEIPT,
            Permissions.Perm.SEARCH_CUSTOMER, Permissions.Perm.VIEW_REPORTS, Permissions.Perm.VIEW_UDHAAR)
            .forEach { assertTrue(Permissions.can(staff, it)) }
    }

    @Test fun employeeCannotTouchOwnerThings() {
        listOf(Permissions.Perm.VIEW_PROFIT, Permissions.Perm.VIEW_DRAWER, Permissions.Perm.ADD_UDHAAR,
            Permissions.Perm.RECORD_PAYMENT, Permissions.Perm.ADD_EXPENSE, Permissions.Perm.CHANGE_STOCK,
            Permissions.Perm.CHANGE_SETTINGS, Permissions.Perm.CHANGE_PIN, Permissions.Perm.BACKUP_RESTORE,
            Permissions.Perm.MANAGE_STAFF)
            .forEach { assertFalse(Permissions.can(staff, it)) }
    }
}
