package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CalcEngineTest {
    private fun calc(s: String) = CalcEngine.evaluate(s)?.toPlainString()

    @Test fun followsOperatorPrecedenceAndBrackets() {
        assertEquals("14", calc("2+3*4"))
        assertEquals("20", calc("(2+3)*4"))
        assertEquals("11.5", calc("2*(3+4)-5/2"))
        assertEquals("5", calc("10-2-3"))
    }

    @Test fun handlesDecimalsAndNegatives() {
        assertEquals("3.75", calc("1.5+2.25"))
        assertEquals("-3", calc("-5+2"))
        assertEquals("2.5", calc("10/4"))
        assertEquals("0.3333333333", calc("1/3"))
    }

    @Test fun badInputGivesNullNotACrash() {
        assertNull(calc("1/0"))
        assertNull(calc("2+*3"))
        assertNull(calc("(2+3"))
        assertNull(calc("2..3"))
        assertNull(calc(""))
    }
}
