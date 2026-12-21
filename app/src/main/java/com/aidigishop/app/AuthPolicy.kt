package com.aidigishop.app

/**
 * Login and session rules as pure logic, so they can be unit tested without a phone.
 * The UI asks these rules before it accepts a PIN, a fingerprint, or a sensitive money or stock change.
 * All times are milliseconds on one monotonic clock (for example SystemClock.elapsedRealtime()).
 */
object AuthPolicy {

    const val IDLE_LOCK_MS = 120_000L
    const val SENSITIVE_REAUTH_MS = 60_000L
    const val RECOVERY_AFTER_FAILURES = 10

    enum class BiometricStatus { AVAILABLE, NOT_ENROLLED, NO_HARDWARE, UNSUPPORTED }

    sealed class Gate {
        object Open : Gate()
        data class Wait(val retryAt: Long) : Gate()
        object RecoveryRequired : Gate()
    }

    /** How long the PIN stays locked after this many wrong PINs in a row. */
    fun lockoutMillis(failures: Int): Long = when {
        failures < 3 -> 0L
        failures == 3 -> 30_000L
        failures == 4 -> 60_000L
        failures <= 6 -> 300_000L
        else -> 900_000L
    }

    fun gate(failures: Int, lastFailureAt: Long, now: Long): Gate {
        if (failures >= RECOVERY_AFTER_FAILURES) return Gate.RecoveryRequired
        val wait = lockoutMillis(failures)
        if (wait == 0L) return Gate.Open
        val retryAt = lastFailureAt + wait
        return if (now >= retryAt) Gate.Open else Gate.Wait(retryAt)
    }

    fun mustAutoLock(lastActivityAt: Long, now: Long): Boolean = now - lastActivityAt >= IDLE_LOCK_MS

    fun sensitiveActionAllowed(lastUnlockAt: Long, now: Long): Boolean =
        now - lastUnlockAt in 0L..SENSITIVE_REAUTH_MS

    /** Fingerprint is offered only when a strong biometric is enrolled. The PIN is always the fallback. */
    fun biometricOffered(status: BiometricStatus): Boolean = status == BiometricStatus.AVAILABLE
}
