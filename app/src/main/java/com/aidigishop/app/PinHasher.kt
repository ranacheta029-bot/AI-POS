package com.aidigishop.app

import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/** PIN storage: only a salted PBKDF2-HMAC-SHA256 hash is kept, never the PIN. Compared in constant time. */
object PinHasher {
    const val ITERATIONS = 600_000
    private const val KEY_BITS = 256
    private val rng = SecureRandom()

    fun newSalt(): ByteArray = ByteArray(16).also { rng.nextBytes(it) }

    fun hash(pin: CharArray, salt: ByteArray, iterations: Int = ITERATIONS): ByteArray {
        val spec = PBEKeySpec(pin, salt, iterations, KEY_BITS)
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
        }
    }

    fun verify(pin: CharArray, salt: ByteArray, expected: ByteArray, iterations: Int = ITERATIONS): Boolean =
        MessageDigest.isEqual(hash(pin, salt, iterations), expected)
}
