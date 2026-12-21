package com.aidigishop.app

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Owner biometric login ko Android Keystore key se bind karta hai.
 * - Key biometric se lock hoti hai aur naya fingerprint/face enroll hote hi invalid ho jati hai (login khud band).
 * - Android individual finger ko pehchan nahi sakta: jo fingerprint pehle se enrolled hai wo ab bhi kaam karega.
 *   Isliye enable karte waqt owner ko confirm karna hota hai ke sirf owner ki biometric enrolled hai.
 */
object BiometricVault {
    private const val KEYSTORE = "AndroidKeyStore"
    private const val ALIAS = "aidigishop_owner_biometric_key"
    private const val PREFS = "aidigishop_security"
    private const val KEY_ENABLED = "owner_biometric_enabled"
    private const val KEY_IV = "owner_biometric_iv"
    private const val KEY_CT = "owner_biometric_ct"
    private val TOKEN = "aidigishop-owner-biometric".toByteArray(Charsets.UTF_8)

    fun isEnabled(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)

    /** Enable ke waqt naya key banata hai (purana hata kar). Ye cipher BiometricPrompt ke CryptoObject mein jata hai. */
    fun newEnrollCipher(): Cipher {
        deleteKey()
        val key = createKey()
        return Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key) }
    }

    /** Biometric pass hone ke baad token encrypt karke save karta hai. */
    fun saveEnrollment(cipher: Cipher, context: Context): Boolean = try {
        val encrypted = cipher.doFinal(TOKEN)
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_IV, Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .putString(KEY_CT, Base64.encodeToString(encrypted, Base64.NO_WRAP))
            .putBoolean(KEY_ENABLED, true)
            .commit()
    } catch (e: Exception) {
        false
    }

    /** Login ke waqt decrypt cipher. Key kharab ya invalid ho to biometric band kar deta hai. */
    fun newUnlockCipher(context: Context): Cipher? {
        val iv = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_IV, null) ?: return null
        return try {
            val key = loadKey() ?: throw IllegalStateException("Biometric key missing")
            Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            }
        } catch (e: Exception) {
            disable(context)
            null
        }
    }

    /** Biometric unlock ke baad token verify karta hai. */
    fun verify(cipher: Cipher, context: Context): Boolean {
        val stored = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_CT, null) ?: return false
        return try {
            cipher.doFinal(Base64.decode(stored, Base64.NO_WRAP)).contentEquals(TOKEN)
        } catch (e: Exception) {
            false
        }
    }

    fun disable(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_ENABLED, false)
            .remove(KEY_IV)
            .remove(KEY_CT)
            .commit()
        deleteKey()
    }

    private fun loadKey(): SecretKey? {
        val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        return keyStore.getKey(ALIAS, null) as? SecretKey
    }

    private fun deleteKey() {
        val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        if (keyStore.containsAlias(ALIAS)) keyStore.deleteEntry(ALIAS)
    }

    private fun createKey(): SecretKey {
        val builder = KeyGenParameterSpec.Builder(
            ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        } else {
            builder.setUserAuthenticationValidityDurationSeconds(-1)
        }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(builder.build())
        return generator.generateKey()
    }
}
