package com.aidigishop.app

/** Settings model and checks. Backup and restore live inside Settings, not on the home screen. */
object ShopSettings {

    enum class Language { ENGLISH, URDU, ROMAN_URDU }

    data class Settings(
        val shopName: String,
        val language: Language = Language.ROMAN_URDU,
        val autoLockMinutes: Int = 2,
        val fingerprintOn: Boolean = true,
        val wallpaperColor: String? = null,
        val wallpaperImageUri: String? = null,
        val easypaisaNumber: String = "",
        val jazzcashNumber: String = ""
    )

    val SECTIONS = listOf("Shop", "Security", "Backup & Restore", "Display", "Payments", "Language")

    private val mobile = Regex("^03\\d{9}$")
    private val hexColor = Regex("^#[0-9A-Fa-f]{6}$")

    /** Problems to fix before saving. An empty list means the settings are fine. */
    fun problems(s: Settings): List<String> {
        val out = mutableListOf<String>()
        if (s.shopName.isBlank() || s.shopName.length > 60) out += "Shop ka naam 1 se 60 huroof ka hona chahiye."
        if (s.autoLockMinutes !in 1..30) out += "Auto lock 1 se 30 minute ke beech hona chahiye."
        val color = s.wallpaperColor
        if (color != null && !hexColor.matches(color)) out += "Wallpaper ka rang #RRGGBB format mein likhein."
        if (s.easypaisaNumber.isNotEmpty() && !mobile.matches(s.easypaisaNumber)) out += "Easypaisa number 03XXXXXXXXX hona chahiye."
        if (s.jazzcashNumber.isNotEmpty() && !mobile.matches(s.jazzcashNumber)) out += "JazzCash number 03XXXXXXXXX hona chahiye."
        return out
    }
}
