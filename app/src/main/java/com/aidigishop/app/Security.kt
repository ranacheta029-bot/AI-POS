package com.aidigishop.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

enum class Role { OWNER, CO_OWNER, EMPLOYEE }

sealed class LoginResult {
    class Ok(val role: Role) : LoginResult()
    class Wrong(val attemptsLeft: Int) : LoginResult()
    class Locked(val seconds: Long) : LoginResult()
}

// PIN aur Recovery Code plain text mein kabhi save nahi hote.
// PBKDF2-HMAC-SHA256 (SHA-256 based), random salt, 100000 iterations.
// 4-digit PIN simple SHA-256 se jaldi tootega, isliye salt + iterations zaroori hain.
object PinCrypto {
    private const val ITERATIONS = 100_000
    private const val CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // 0, O, 1, I hata diye
    private val rng = SecureRandom()

    fun isPin(p: String, allowedLengths: Set<Int> = setOf(4, 6, 8)): Boolean = p.length in allowedLengths && p.all { it in '0'..'9' }

    fun newSalt(): String = ByteArray(16).also { rng.nextBytes(it) }.toHex()

    fun hash(secret: String, saltHex: String): String {
        val spec = PBEKeySpec(secret.toCharArray(), saltHex.fromHex(), ITERATIONS, 256)
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                .generateSecret(spec).encoded.toHex()
        } finally {
            spec.clearPassword()
        }
    }

    // Constant-time compare (timing attack se bachao)
    fun matches(secret: String, saltHex: String, expectedHash: String): Boolean =
        MessageDigest.isEqual(hash(secret, saltHex).toByteArray(), expectedHash.toByteArray())

    // 16 characters, XXXX-XXXX-XXXX-XXXX format
    fun newRecoveryCode(): String =
        (1..16).map { CODE_CHARS[rng.nextInt(CODE_CHARS.length)] }
            .chunked(4)
            .joinToString("-") { it.joinToString("") }

    fun normalizeCode(code: String): String = code.replace("-", "").replace(" ", "").uppercase()

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }

    private fun String.fromHex(): ByteArray =
        ByteArray(length / 2) { substring(it * 2, it * 2 + 2).toInt(16).toByte() }
}

class PinService(private val dao: SecurityDao, private val activityDao: ActivityDao? = null, private val alertDao: AlertDao? = null) {

    // Login attempts ek ek karke chalen: parallel taps lockout counter ko bypass na karein.
    private val loginMutex = Mutex()

    companion object {
        const val MAX_WRONG = 3
        const val LOCK_MS = 60_000L   // 3 galat PIN ke baad 60 second lock
    }

    suspend fun isSetUp(): Boolean = dao.get() != null

    // Pehli dafa setup. Recovery Code return hota hai, ye sirf ek dafa dikhega.
    suspend fun setup(ownerPin: String, employeePin: String, ownerPinLength: Int = ownerPin.length, employeePinLength: Int = employeePin.length): String = withContext(Dispatchers.Default) {
        require(ownerPinLength in setOf(6, 8) && employeePinLength in setOf(4, 6))
        require(ownerPin.length == ownerPinLength && employeePin.length == employeePinLength)
        require(ownerPin != employeePin)
        val recovery = PinCrypto.newRecoveryCode()
        val oS = PinCrypto.newSalt()
        val eS = PinCrypto.newSalt()
        val rS = PinCrypto.newSalt()
        dao.save(
            SecurityData(
                ownerHash = PinCrypto.hash(ownerPin, oS), ownerSalt = oS,
                employeeHash = PinCrypto.hash(employeePin, eS), employeeSalt = eS,
                recoveryHash = PinCrypto.hash(PinCrypto.normalizeCode(recovery), rS), recoverySalt = rS,
                ownerPinLength = ownerPinLength, employeePinLength = employeePinLength
            )
        )
        recovery
    }

    suspend fun login(pin: String): LoginResult = loginMutex.withLock { loginLocked(pin) }

    private suspend fun loginLocked(pin: String): LoginResult {
        val s = dao.get() ?: return LoginResult.Wrong(MAX_WRONG)
        val now = System.currentTimeMillis()
        if (s.lockedUntil > now) return LoginResult.Locked((s.lockedUntil - now + 999) / 1000)
        // Har submitted value hash comparison se guzarta hai; invalid-length attempts bhi lockout count mein aati hain.
        val role = withContext(Dispatchers.Default) {
            when {
                PinCrypto.matches(pin, s.ownerSalt, s.ownerHash) -> Role.OWNER
                s.coOwnerHash.isNotBlank() && PinCrypto.matches(pin, s.coOwnerSalt, s.coOwnerHash) -> Role.CO_OWNER
                PinCrypto.matches(pin, s.employeeSalt, s.employeeHash) -> Role.EMPLOYEE
                else -> null
            }
        }

        if (role != null) {
            dao.save(s.copy(failedAttempts = 0, lockedUntil = 0L))
            runCatching { activityDao?.add(ActivityLog(role=role.name,action="LOGIN",detail="Successful login",createdAt=now)) }
            return LoginResult.Ok(role)
        }

        val fails = s.failedAttempts + 1
        runCatching { activityDao?.add(ActivityLog(role="UNKNOWN",action="PIN_FAILED",detail="Incorrect PIN attempt $fails",createdAt=now)) }
        if (fails >= MAX_WRONG) {
            runCatching { alertDao?.add(ShopAlert(kind="AI_GUARD",message="Repeated incorrect PIN attempts detected",dayKey=DateKeys.today())) }
            dao.save(s.copy(failedAttempts = 0, lockedUntil = now + LOCK_MS))
            return LoginResult.Locked(LOCK_MS / 1000)
        }
        dao.save(s.copy(failedAttempts = fails))
        return LoginResult.Wrong(MAX_WRONG - fails)
    }

    // Recovery Code sahi ho to naya owner PIN set hota hai aur NAYA recovery code milta hai.
    // Purana code us waqt hi khatam ho jata hai.
    suspend fun recover(code: String, newOwnerPin: String): String? {
        val s = dao.get() ?: return null
        if (!PinCrypto.isPin(newOwnerPin, setOf(6, 8))) return null

        val newCode = withContext(Dispatchers.Default) {
            val codeOk = PinCrypto.matches(PinCrypto.normalizeCode(code), s.recoverySalt, s.recoveryHash)
            val pinOk = !PinCrypto.matches(newOwnerPin, s.employeeSalt, s.employeeHash) &&
                    (s.coOwnerHash.isBlank() || !PinCrypto.matches(newOwnerPin, s.coOwnerSalt, s.coOwnerHash))
            if (!codeOk || !pinOk) {
                null
            } else {
                val fresh = PinCrypto.newRecoveryCode()
                val oS = PinCrypto.newSalt()
                val rS = PinCrypto.newSalt()
                dao.save(
                    s.copy(
                        ownerHash = PinCrypto.hash(newOwnerPin, oS), ownerSalt = oS, ownerPinLength = newOwnerPin.length,
                        recoveryHash = PinCrypto.hash(PinCrypto.normalizeCode(fresh), rS), recoverySalt = rS,
                        failedAttempts = 0, lockedUntil = 0L
                    )
                )
                fresh
            }
        }
        return newCode
    }

    suspend fun changeOwnerPin(newPin: String): String? {
        if (!PinCrypto.isPin(newPin, setOf(6, 8))) return "Owner PIN 6 ya 8 digit hona chahiye"
        val s = dao.get() ?: return "Owner setup missing"
        val conflicts = withContext(Dispatchers.Default) {
            PinCrypto.matches(newPin, s.employeeSalt, s.employeeHash) ||
                (s.coOwnerHash.isNotBlank() && PinCrypto.matches(newPin, s.coOwnerSalt, s.coOwnerHash))
        }
        if (conflicts) return "Owner PIN Employee/Co-owner PIN se alag hona chahiye"
        val salt = PinCrypto.newSalt()
        val hash = withContext(Dispatchers.Default) { PinCrypto.hash(newPin, salt) }
        dao.save(s.copy(ownerHash=hash, ownerSalt=salt, ownerPinLength=newPin.length, failedAttempts=0, lockedUntil=0L))
        return null
    }

    suspend fun changeEmployeePin(newPin: String): String? {
        if (!PinCrypto.isPin(newPin, setOf(4, 6))) return "Employee PIN 4 ya 6 digit hona chahiye"
        val s = dao.get() ?: return "Owner setup missing"
        val conflicts = withContext(Dispatchers.Default) {
            PinCrypto.matches(newPin, s.ownerSalt, s.ownerHash) || (s.coOwnerHash.isNotBlank() && PinCrypto.matches(newPin, s.coOwnerSalt, s.coOwnerHash))
        }
        if (conflicts) return "Employee PIN Owner / Co-owner PIN se alag hona chahiye"
        val salt = PinCrypto.newSalt()
        val hash = withContext(Dispatchers.Default) { PinCrypto.hash(newPin, salt) }
        dao.save(s.copy(employeeHash=hash, employeeSalt=salt, employeePinLength=newPin.length, failedAttempts=0, lockedUntil=0L))
        return null
    }

    suspend fun hasCoOwnerPin(): Boolean = dao.get()?.coOwnerHash?.isNotBlank() == true

    suspend fun setCoOwnerPin(pin: String): String? {
        if (!PinCrypto.isPin(pin, setOf(4))) return "Co-owner PIN 4 digit hona chahiye"
        val s = dao.get() ?: return "Owner setup missing"
        val conflicts = withContext(Dispatchers.Default) {
            PinCrypto.matches(pin, s.ownerSalt, s.ownerHash) || PinCrypto.matches(pin, s.employeeSalt, s.employeeHash)
        }
        if (conflicts) return "Co-owner PIN owner/employee PIN se alag hona chahiye"
        val salt = PinCrypto.newSalt()
        val hash = withContext(Dispatchers.Default) { PinCrypto.hash(pin, salt) }
        dao.save(s.copy(coOwnerHash = hash, coOwnerSalt = salt))
        runCatching { activityDao?.add(ActivityLog(role="OWNER",action="COOWNER_PIN_SET",detail="Co-owner access configured",createdAt=System.currentTimeMillis())) }
        return null
    }

    suspend fun removeCoOwnerPin() {
        val s = dao.get() ?: return
        dao.save(s.copy(coOwnerHash = "", coOwnerSalt = ""))
        runCatching { activityDao?.add(ActivityLog(role="OWNER",action="COOWNER_PIN_REMOVED",detail="Co-owner access removed",createdAt=System.currentTimeMillis())) }
    }

    // Discount 500 se zyada ke liye: sirf Owner PIN approve karega
    suspend fun ownerApproves(pin: String): Boolean =
        (login(pin) as? LoginResult.Ok)?.role == Role.OWNER
}
