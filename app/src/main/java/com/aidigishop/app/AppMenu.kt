package com.aidigishop.app

/**
 * Side menu as in the HUBOS screenshots. Owner sees every item. Staff sees only the sales counter and
 * digital services. Screens are built from this list, so the menu and the access rule cannot drift apart.
 */
object AppMenu {

    data class Item(val label: String, val section: String, val icon: String, val ownerOnly: Boolean)

    private const val TOP = "Top"
    private const val SALES = "Sales counter"
    private const val DIGITAL = "Digital services"
    private const val BUSINESS = "Business control"
    private const val WORKSPACE = "Owner workspace"
    private const val ADMIN = "Administration"

    val ALL: List<Item> = listOf(
        Item("Dashboard", TOP, "dash", true), Item("Product & Stock", TOP, "box", true),
        Item("Stock Reports", TOP, "chart", true), Item("Sales & Staff Reports", TOP, "report", true),
        Item("Expenses", TOP, "exp", true),
        Item("Home", SALES, "home", false), Item("Find Any Item", SALES, "search", false),
        Item("Accessories POS", SALES, "pos", false), Item("Mobile Sales", SALES, "mobile", false),
        Item("Buy Used Phone", SALES, "used", false), Item("Mobile Repairs", SALES, "repair", false),
        Item("Mobile Packages", SALES, "pack", false), Item("Bank Transfers", SALES, "bank", false),
        Item("Customers", SALES, "cust", false), Item("Daily Expenses", SALES, "dexp", false),
        Item("Cash In / Out", SALES, "cash", false), Item("Attendance", SALES, "att", false),
        Item("Sales History", SALES, "hist", false), Item("Shop Alerts", SALES, "alert", false),
        Item("Shop Assistant", SALES, "ai", false), Item("Phone Features", SALES, "phone", false),
        Item("SIM & Telecom", DIGITAL, "sim", false), Item("Mobile Load", DIGITAL, "load", false),
        Item("JazzCash", DIGITAL, "jazz", false), Item("Easypaisa", DIGITAL, "easy", false),
        Item("Easypaisa Merchant", DIGITAL, "emerch", false), Item("Load Wallet", DIGITAL, "wallet", false),
        Item("Mobile Stock / IMEI", BUSINESS, "imei", true), Item("Installments", BUSINESS, "inst", true),
        Item("Add Stock (Invoice)", BUSINESS, "stockin", true), Item("Purchases & Suppliers", BUSINESS, "purch", true),
        Item("Purchase Orders", BUSINESS, "po", true), Item("Grand Total", BUSINESS, "total", true),
        Item("Accounts & Cash Close", BUSINESS, "close", true), Item("Returns & Warranty", BUSINESS, "return", true),
        Item("Employee Activity", BUSINESS, "emp", true),
        Item("Used Phone Purchase Records", WORKSPACE, "usedrec", true), Item("Reports", WORKSPACE, "report", true),
        Item("Budget & Expenses", WORKSPACE, "budget", true), Item("Staff Salary", WORKSPACE, "salary", true),
        Item("Daily Report", WORKSPACE, "daily", true), Item("Security Center", WORKSPACE, "sec", true),
        Item("AI System Guardian", WORKSPACE, "guard", true), Item("Excel Sheet", WORKSPACE, "excel", true),
        Item("Cashless Payments", WORKSPACE, "cashless", true), Item("Online Store Control", WORKSPACE, "online", true),
        Item("Settings", ADMIN, "settings", true)
    )

    fun visible(role: Permissions.Role): List<Item> =
        if (role == Permissions.Role.OWNER) ALL else ALL.filter { !it.ownerOnly }

    /** The few windows that matter most. Everything else is under More; settings and backup live in Settings. */
    private val HOME = listOf(
        "Accessories POS", "Mobile Sales", "Buy Used Phone", "Mobile Repairs", "Find Any Item",
        "Shop Assistant", "Customers", "JazzCash", "Shop Alerts"
    )

    fun homeTiles(role: Permissions.Role): List<Item> {
        val items = visible(role)
        return HOME.mapNotNull { label -> items.firstOrNull { it.label == label } }
    }

    fun moreItems(role: Permissions.Role): List<Item> =
        visible(role).filter { it.label !in HOME && it.label !in setOf("Home", "Dashboard", "Settings") }
}
