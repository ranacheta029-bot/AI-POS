package com.aidigishop.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SecurityGuardTest {
    private fun ok() = SecurityGuard.Check(amountPaisa = 50000L, name = "Ali", qty = 1, stockNow = 5, costPaisa = 30000L)

    @Test fun validEntryCanBeSaved() {
        val issues = SecurityGuard.review(ok())
        assertTrue(issues.isEmpty())
        assertTrue(SecurityGuard.canSave(issues))
    }

    @Test fun missingAmountOrNameBlocks() {
        assertFalse(SecurityGuard.canSave(SecurityGuard.review(ok().copy(amountPaisa = null))))
        assertFalse(SecurityGuard.canSave(SecurityGuard.review(ok().copy(amountPaisa = 0L))))
        assertFalse(SecurityGuard.canSave(SecurityGuard.review(ok().copy(name = "  "))))
    }

    @Test fun duplicateTidBlocksEvenWithDifferentCase() {
        val issues = SecurityGuard.review(ok().copy(tid = "tx-9001", existingTids = setOf("TX-9001")))
        assertTrue(issues.any { it.level == SecurityGuard.Level.BLOCK && it.message.contains("duplicate") })
        assertFalse(SecurityGuard.canSave(issues))
    }

    @Test fun negativeStockBlocks() {
        assertFalse(SecurityGuard.canSave(SecurityGuard.review(ok().copy(qty = 6, stockNow = 5))))
    }

    @Test fun lossAndBigUdhaarWarnButDoNotBlock() {
        val loss = SecurityGuard.review(ok().copy(costPaisa = 90000L))
        assertTrue(loss.any { it.level == SecurityGuard.Level.WARN })
        assertTrue(SecurityGuard.canSave(loss))
        val udhaar = SecurityGuard.review(ok().copy(udhaarAfterPaisa = 2_500_000L))
        assertTrue(udhaar.any { it.level == SecurityGuard.Level.WARN })
        assertTrue(SecurityGuard.canSave(udhaar))
    }
}
