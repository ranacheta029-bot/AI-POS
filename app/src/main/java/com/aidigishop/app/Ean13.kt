package com.aidigishop.app

/** Barcode check digit validation for EAN-13 and UPC-A (UPC-A is EAN-13 with a leading 0). */
object Ean13 {
    fun isValid(code: String): Boolean {
        val digits = code.trim()
        if (digits.isEmpty() || !digits.all { it in '0'..'9' }) return false
        val full = when (digits.length) {
            13 -> digits
            12 -> "0$digits"
            else -> return false
        }
        val sum = full.dropLast(1).mapIndexed { i, c -> (c - '0') * (if (i % 2 == 0) 1 else 3) }.sum()
        return (10 - sum % 10) % 10 == full.last() - '0'
    }
}
