package au.com.tyrebiter.app.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The session, sealed with a key that never leaves the phone's Android Keystore (AES-GCM): what's in the app's own
 * storage is unreadable without that phone's key, which isn't backed up or copied to another phone. A session that
 * can't be opened (the key's gone after a restore) is no session: the member signs in again.
 */
class KeystoreTokenStore(context: Context) : TokenStore {
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val keys = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (keys.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    override fun load(): Tokens? = try {
        prefs.getString(FIELD, null)?.let { sealed ->
            val bytes = Base64.decode(sealed, Base64.NO_WRAP)
            val cipher = Cipher.getInstance(CIPHER)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, IV))
            val plain = cipher.doFinal(bytes, IV, bytes.size - IV)
            TyrebiterApi.json.decodeFromString(Tokens.serializer(), String(plain, Charsets.UTF_8))
        }
    } catch (_: Exception) {
        prefs.edit { remove(FIELD) }
        null
    }

    override fun save(tokens: Tokens?) {
        if (tokens == null) {
            prefs.edit { remove(FIELD) }
            return
        }
        try {
            val cipher = Cipher.getInstance(CIPHER)
            cipher.init(Cipher.ENCRYPT_MODE, key())
            val sealed = cipher.iv + cipher.doFinal(TyrebiterApi.json.encodeToString(Tokens.serializer(), tokens).toByteArray(Charsets.UTF_8))
            prefs.edit { putString(FIELD, Base64.encodeToString(sealed, Base64.NO_WRAP)) }
        } catch (_: Exception) {
            // not kept: signed in until the app closes
            prefs.edit { remove(FIELD) }
        }
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "tyrebiter.session"
        const val CIPHER = "AES/GCM/NoPadding"
        const val FIELD = "sealed"
        const val IV = 12
    }
}
