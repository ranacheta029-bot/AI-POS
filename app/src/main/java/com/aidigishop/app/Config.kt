package com.aidigishop.app

import java.time.LocalTime

// Dukan ka naam. Settings screen aane par yahan se aayega.
object ShopInfo {
    const val NAME = "Meri Dukan"
}

// Parchi ke liye time, seconds ke bina
fun nowTime(): String = LocalTime.now().withSecond(0).withNano(0).toString()

// 3520112345678 -> 35201-1234567-8
fun formatCnic(digits: String): String =
    if (digits.length == 13) {
        "${digits.substring(0, 5)}-${digits.substring(5, 12)}-${digits.substring(12)}"
    } else {
        digits
    }
