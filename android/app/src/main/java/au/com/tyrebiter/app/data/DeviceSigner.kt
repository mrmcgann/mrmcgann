package au.com.tyrebiter.app.data

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/**
 * This device's own key, which signs each time a session's carried on (X-Device-Key and X-Device-Proof, on /api/auth calls only). Kept
 * where it can't be copied from, so a session copied off the device is no use anywhere else: the API ends it.
 */
interface DeviceSigner {
    /** Its public half, as the API reads it (SubjectPublicKeyInfo, base64). Null: this device can't keep one. */
    val publicKey: String?

    /** The text signed (ECDSA with SHA-256, DER), base64. Null when it can't be just now. */
    fun sign(text: String): String?

    /** What's signed to carry a session on: its refresh token, which is only ever good once. */
    fun proof(refresh: String): String? = sign("tyrebiter refresh $refresh")
}

/**
 * The key in the Android Keystore: made in the device's secure hardware (a chip of its own, StrongBox, where there is one), where
 * nothing can read it, this app included; never in a backup, and never on another device.
 */
class KeystoreSigner : DeviceSigner {
    private val lock = Any()
    private var spki: String? = null

    override val publicKey: String? get() = synchronized(lock) { spki ?: runCatching { found() ?: made() }.getOrNull()?.also { spki = it } }

    /** (One that's gone for good is made again: the API says no to it, and they log in again, which is better than never being told.) */
    override fun sign(text: String): String? = synchronized(lock) {
        try {
            signed(key() ?: again(), text)
        } catch (_: KeyPermanentlyInvalidatedException) {
            runCatching { signed(again(), text) }.getOrNull()
        } catch (_: Exception) {
            null
        }
    }

    private fun signed(key: PrivateKey, text: String): String = Signature.getInstance("SHA256withECDSA").run {
        initSign(key)
        update(text.toByteArray(Charsets.UTF_8))
        Base64.getEncoder().encodeToString(sign())
    }

    private fun key(): PrivateKey? = runCatching { keys().getKey(ALIAS, null) as? PrivateKey }.getOrNull()

    private fun again(): PrivateKey {
        runCatching { keys().deleteEntry(ALIAS) }
        spki = made()
        return keys().getKey(ALIAS, null) as PrivateKey
    }

    private fun keys(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    private fun found(): String? = keys().getCertificate(ALIAS)?.publicKey?.encoded?.let { Base64.getEncoder().encodeToString(it) }

    private fun made(): String? {
        // (a chip of its own can be missing, or full: the ordinary secure hardware then)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || runCatching { make(strongBox = true) }.isFailure) make(strongBox = false)
        return found()
    }

    private fun make(strongBox: Boolean) {
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .apply { if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) setIsStrongBoxBacked(true) }
            .build()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply { initialize(spec) }.generateKeyPair()
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "tyrebiter.device"
    }
}
