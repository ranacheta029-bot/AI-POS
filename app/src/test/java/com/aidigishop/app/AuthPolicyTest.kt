package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AuthPolicyTest {
    @Test fun lockoutGrowsWithWrongPins() {
        assertEquals(0L, AuthPolicy.lockoutMillis(2))
        assertEquals(30_000L, AuthPolicy.lockoutMillis(3))
        assertEquals(60_000L, AuthPolicy.lockoutMillis(4))
        assertEquals(300_000L, AuthPolicy.lockoutMillis(5))
        assertEquals(900_000L, AuthPolicy.lockoutMillis(7))
    }

    @Test fun gateWaitsThenOpens() {
        assertEquals(AuthPolicy.Gate.Open, AuthPolicy.gate(2, 0L, 1_000L))
        assertEquals(AuthPolicy.Gate.Wait(30_000L), AuthPolicy.gate(3, 0L, 10_000L))
        assertEquals(AuthPolicy.Gate.Open, AuthPolicy.gate(3, 0L, 30_000L))
    }

    @Test fun tenWrongPinsNeedOwnerRecovery() {
        assertEquals(AuthPolicy.Gate.RecoveryRequired, AuthPolicy.gate(10, 0L, 5_000_000L))
    }

    @Test fun idleLockAfterTwoMinutes() {
        assertFalse(AuthPolicy.mustAutoLock(0L, 119_999L))
        assertTrue(AuthPolicy.mustAutoLock(0L, 120_000L))
    }

    @Test fun sensitiveActionNeedsFreshUnlock() {
        assertTrue(AuthPolicy.sensitiveActionAllowed(0L, 60_000L))
        assertFalse(AuthPolicy.sensitiveActionAllowed(0L, 60_001L))
        assertFalse(AuthPolicy.sensitiveActionAllowed(5_000L, 1_000L))
    }

    @Test fun fingerprintOnlyWhenStronglyEnrolled() {
        assertTrue(AuthPolicy.biometricOffered(AuthPolicy.BiometricStatus.AVAILABLE))
        assertFalse(AuthPolicy.biometricOffered(AuthPolicy.BiometricStatus.NOT_ENROLLED))
        assertFalse(AuthPolicy.biometricOffered(AuthPolicy.BiometricStatus.NO_HARDWARE))
    }
}
