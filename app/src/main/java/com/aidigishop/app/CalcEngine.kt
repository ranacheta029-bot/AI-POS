package com.aidigishop.app

import java.math.BigDecimal
import java.math.RoundingMode

/** Calculator brain: + - * / ( ), decimals, unary minus. Returns null for bad input or divide by zero. No eval. */
object CalcEngine {

    fun evaluate(text: String): BigDecimal? = try {
        val p = Parser(text.filter { !it.isWhitespace() })
        val v = p.expr()
        if (p.atEnd()) v.stripTrailingZeros() else null
    } catch (e: ArithmeticException) {
        null
    } catch (e: IllegalArgumentException) {
        null
    }

    private class Parser(private val s: String) {
        private var i = 0

        fun atEnd(): Boolean = i == s.length

        private fun peek(): Char? = if (i < s.length) s[i] else null

        fun expr(): BigDecimal {
            var v = term()
            while (true) {
                when (peek()) {
                    '+' -> { i++; v = v.add(term()) }
                    '-' -> { i++; v = v.subtract(term()) }
                    else -> return v
                }
            }
        }

        private fun term(): BigDecimal {
            var v = factor()
            while (true) {
                when (peek()) {
                    '*' -> { i++; v = v.multiply(factor()) }
                    '/' -> { i++; v = v.divide(factor(), 10, RoundingMode.HALF_UP) }
                    else -> return v
                }
            }
        }

        private fun factor(): BigDecimal {
            val c = peek() ?: throw IllegalArgumentException("unexpected end")
            return when {
                c == '-' -> { i++; factor().negate() }
                c == '(' -> {
                    i++
                    val v = expr()
                    if (peek() != ')') throw IllegalArgumentException("missing )")
                    i++
                    v
                }
                c.isDigit() || c == '.' -> number()
                else -> throw IllegalArgumentException("bad character")
            }
        }

        private fun number(): BigDecimal {
            val start = i
            while (i < s.length && (s[i].isDigit() || s[i] == '.')) i++
            return BigDecimal(s.substring(start, i))
        }
    }
}
