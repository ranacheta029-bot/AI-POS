package com.aidigishop.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// Database ki passphrase: random 32 bytes.
// Ye Android Keystore ki AES key se encrypt hokar phone par rakhi jaati hai.
// Keystore ki key phone se bahar nahi nikalti (jahan support ho wahan hardware mein).
object KeyVault {
    private const val KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "aidigishop_db_wrap_key"
    private const val PREFS = "vault"
    private const val PREF_WRAPPED = "wrapped_db_key"
    private const val GCM_TAG_BITS = 128

    fun dbPassphrase(context: Context): ByteArray {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val stored = prefs.getString(PREF_WRAPPED, null)
        if (stored == null) {
            val raw = ByteArray(32).also { SecureRandom().nextBytes(it) }
            storePassphrase(context, raw)
            return raw
        }
        val parts = stored.split(":")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(
            Cipher.DECRYPT_MODE,
            wrapKey(),
            GCMParameterSpec(GCM_TAG_BITS, Base64.decode(parts[0], Base64.NO_WRAP))
        )
        return cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP))
    }

    fun storePassphrase(context: Context, raw: ByteArray) {
        require(raw.size == 32) { "Database key must be 32 bytes" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, wrapKey())
        val encrypted = cipher.doFinal(raw)
        val blob = Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" +
                Base64.encodeToString(encrypted, Base64.NO_WRAP)
        check(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(PREF_WRAPPED, blob).commit()) {
            "Database key could not be persisted"
        }
    }

    /** Wrapped key snapshot is ciphertext protected by Android Keystore; used only for restore rollback. */
    fun snapshotWrapped(context: Context): String? = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(PREF_WRAPPED, null)

    fun restoreWrapped(context: Context, wrapped: String?) {
        val edit = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (wrapped.isNullOrBlank()) edit.remove(PREF_WRAPPED) else edit.putString(PREF_WRAPPED, wrapped)
        check(edit.commit()) { "Database key rollback could not be saved" }
    }

    fun destroy(context: Context) {
        val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS)
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
    }

    private fun wrapKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        gen.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }
}
