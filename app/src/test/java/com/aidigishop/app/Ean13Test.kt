package com.aidigishop.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Ean13Test {
    @Test fun acceptsRealCodesAndUpcA() {
        assertTrue(Ean13.isValid("4006381333931"))
        assertTrue(Ean13.isValid(" 4006381333931 "))
        assertTrue(Ean13.isValid("036000291452"))
    }

    @Test fun rejectsWrongCheckDigitLengthAndLetters() {
        assertFalse(Ean13.isValid("4006381333932"))
        assertFalse(Ean13.isValid("123"))
        assertFalse(Ean13.isValid("40063813339A1"))
        assertFalse(Ean13.isValid(""))
    }
}
