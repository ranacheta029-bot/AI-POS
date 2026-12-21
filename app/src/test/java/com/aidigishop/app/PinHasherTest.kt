package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PinHasherTest {
    @Test fun verifiesOnlyTheRightPin() {
        val salt = PinHasher.newSalt()
        val stored = PinHasher.hash("4821".toCharArray(), salt, 1000)
        assertTrue(PinHasher.verify("4821".toCharArray(), salt, stored, 1000))
        assertFalse(PinHasher.verify("4822".toCharArray(), salt, stored, 1000))
    }

    @Test fun sameDigitsWithDifferentSaltGiveDifferentHash() {
        val a = PinHasher.hash("1357".toCharArray(), ByteArray(16) { 1 }, 1000)
        val b = PinHasher.hash("1357".toCharArray(), ByteArray(16) { 2 }, 1000)
        assertFalse(a.contentEquals(b))
        assertEquals(32, a.size)
    }

    @Test fun storedValueDoesNotContainThePin() {
        val h = PinHasher.hash("1234".toCharArray(), PinHasher.newSalt(), 1000)
        assertFalse(String(h, Charsets.ISO_8859_1).contains("1234"))
    }

    @Test fun iterationsMeetTheFloor() {
        assertTrue(PinHasher.ITERATIONS >= 600_000)
    }
}
