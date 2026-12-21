package com.aidigishop.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BusinessRulesTest {
    @Test fun moneyParsingUsesPaisaAndRejectsOverflow() {
        assertEquals(12346L, Money.fromRupees("123.456"))
        assertEquals(0L, Money.fromRupees("0"))
        assertNull(Money.fromRupees("-10"))
        assertNull(Money.fromRupees("not money"))
        assertNull(Money.fromRupees("999999999999999999999999"))
    }

    @Test fun attendanceHalfDayIsHalfSalary() {
        assertEquals(2, AttendanceRules.units("Aaya"))
        assertEquals(1, AttendanceRules.units("Half Day"))
        assertEquals(0, AttendanceRules.units("Chutti"))
        assertEquals(15000L, AttendanceRules.monthEarnings(10000L, listOf(
            Attendance(employeeId=1, dayKey="2026-12-01", status="Aaya", createdAt=1),
            Attendance(employeeId=1, dayKey="2026-12-02", status="Half Day", createdAt=2)
        )))
    }

    @Test fun salaryAdvanceCarriesForward() {
        assertEquals(Pair(7000L, 0L), AttendanceRules.settle(10000L, 3000L))
        assertEquals(Pair(0L, 2000L), AttendanceRules.settle(10000L, 12000L))
    }

    @Test fun khataLimitDoesNotOverflow() {
        assertTrue(KhataRules.canTakeUdhaar(1000L, 5000L, 4000L))
        assertFalse(KhataRules.canTakeUdhaar(1000L, 5000L, 4001L))
        assertFalse(KhataRules.canTakeUdhaar(Long.MAX_VALUE, Long.MAX_VALUE, 1L))
    }

    @Test fun profitSubtractsCostAndAllExpenses() {
        assertEquals(3500L, ProfitRules.net(10000L, 4000L, 1500L, 1000L))
    }
    @Test fun ownerAndEmployeePinLengthsAreEnforcedSeparately() {
        assertTrue(PinCrypto.isPin("123456", setOf(6, 8)))
        assertTrue(PinCrypto.isPin("12345678", setOf(6, 8)))
        assertFalse(PinCrypto.isPin("1234", setOf(6, 8)))
        assertTrue(PinCrypto.isPin("1234", setOf(4, 6)))
        assertTrue(PinCrypto.isPin("123456", setOf(4, 6)))
        assertFalse(PinCrypto.isPin("12a456", setOf(4, 6)))
    }

    @Test fun recoveryLockPolicyIsThreeAttemptsAndSixtySeconds() {
        assertEquals(3, PinService.MAX_WRONG)
        assertEquals(60_000L, PinService.LOCK_MS)
    }

}
