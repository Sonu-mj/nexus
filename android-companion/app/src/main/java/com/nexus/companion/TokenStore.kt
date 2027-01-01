package com.nexus.companion

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * The ONLY persisted state in the whole app: the device token (plus its
 * device id and host), in EncryptedSharedPreferences backed by an
 * Android Keystore master key. No chat, files, history or policy on disk.
 */
object TokenStore {
    const val DEFAULT_HOST = "nexus-api.crazzyjadu.workers.dev"

    /** Host lock: pairing and all traffic only ever talk to this host. */
    val ALLOWED_HOSTS: Set<String> = setOf(DEFAULT_HOST)

    private const val PREFS_NAME = "nexus_device"
    private const val KEY_TOKEN = "device_token"
    private const val KEY_DEVICE_ID = "device_id"
    private const val KEY_HOST = "host"

    data class Pairing(val token: String, val deviceId: String?, val host: String)

    @Volatile
    private var prefs: SharedPreferences? = null

    private fun prefs(context: Context): SharedPreferences {
        prefs?.let { return it }
        synchronized(this) {
            prefs?.let { return it }
            val masterKey = MasterKey.Builder(context.applicationContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            val created = EncryptedSharedPreferences.create(
                context.applicationContext,
                PREFS_NAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
            prefs = created
            return created
        }
    }

    fun save(context: Context, token: String, deviceId: String?, host: String) {
        require(host in ALLOWED_HOSTS) { "Host is not allowed: $host" }
        prefs(context).edit()
            .putString(KEY_TOKEN, token)
            .putString(KEY_DEVICE_ID, deviceId)
            .putString(KEY_HOST, host)
            .apply()
    }

    fun load(context: Context): Pairing? {
        val store = prefs(context)
        val token = store.getString(KEY_TOKEN, null)?.takeIf { it.isNotBlank() }
            ?: return null
        val host = store.getString(KEY_HOST, DEFAULT_HOST) ?: DEFAULT_HOST
        if (host !in ALLOWED_HOSTS) return null
        return Pairing(
            token = token,
            deviceId = store.getString(KEY_DEVICE_ID, null),
            host = host,
        )
    }

    fun clear(context: Context) {
        prefs(context).edit().clear().apply()
    }

    fun isPaired(context: Context): Boolean = load(context) != null
}
