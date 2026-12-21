package com.aidigishop.app

/** Access control. Owner can do everything. Employee can sell, search, print and read reports. */
object Permissions {

    enum class Role { OWNER, EMPLOYEE }

    enum class Perm {
        VIEW_DASHBOARD, MAKE_SALE, PRINT_RECEIPT, SEARCH_CUSTOMER, VIEW_REPORTS, VIEW_UDHAAR,
        VIEW_PROFIT, VIEW_DRAWER, ADD_UDHAAR, RECORD_PAYMENT, ADD_EXPENSE, CHANGE_STOCK,
        CHANGE_SETTINGS, CHANGE_PIN, BACKUP_RESTORE, MANAGE_STAFF
    }

    private val employeeAllowed = setOf(
        Perm.VIEW_DASHBOARD, Perm.MAKE_SALE, Perm.PRINT_RECEIPT,
        Perm.SEARCH_CUSTOMER, Perm.VIEW_REPORTS, Perm.VIEW_UDHAAR
    )

    fun can(role: Role, perm: Perm): Boolean = role == Role.OWNER || perm in employeeAllowed
}
