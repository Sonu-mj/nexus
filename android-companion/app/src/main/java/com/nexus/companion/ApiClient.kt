package com.nexus.companion

import android.os.Build
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * HTTPS calls to the paired Worker host. Host-locked and TLS-only:
 * the host must be in [TokenStore.ALLOWED_HOSTS] and every URL is https.
 * All calls are synchronous; callers run them on a background thread.
 */
object ApiClient {
    private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()

    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    fun deviceLabel(): String {
        val model = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android device"
        return model
    }

    /**
     * POST /api/android/pair/complete {code,label,capabilities}
     * Accepts {deviceToken,deviceId}, {token,id} or a nested device object.
     */
    fun pairComplete(host: String, code: String): TokenStore.Pairing {
        require(host in TokenStore.ALLOWED_HOSTS) { "Host is not allowed: $host" }
        val body = Json.stringify(
            linkedMapOf<String, Any?>(
                "code" to code.trim().uppercase(),
                "label" to deviceLabel(),
                "capabilities" to CommandCodec.CAPABILITIES,
            ),
        )
        val request = Request.Builder()
            .url("https://$host/api/android/pair/complete")
            .post(body.toRequestBody(JSON_MEDIA))
            .build()
        http.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IOException("Pairing failed (HTTP ${response.code})")
            }
            val root = Json.parseObject(text)
            val nested = root.objectOrNull("device") ?: emptyMap()
            val token = root.stringOrNull("deviceToken")
                ?: root.stringOrNull("token")
                ?: nested.stringOrNull("deviceToken")
                ?: nested.stringOrNull("token")
                ?: throw IOException("Pairing response had no device token")
            val deviceId = root.stringOrNull("deviceId")
                ?: root.stringOrNull("id")
                ?: nested.stringOrNull("deviceId")
                ?: nested.stringOrNull("id")
            // Pair response carries the initial config; apply it to RAM.
            if (root.objectOrNull("config") != null) {
                NexusBus.policy = DevicePolicy.fromConfigJson(root)
            }
            return TokenStore.Pairing(token = token, deviceId = deviceId, host = host)
        }
    }

    /** GET /api/android/config with the device token. Updates RAM policy. */
    fun fetchConfig(pairing: TokenStore.Pairing): DevicePolicy {
        val request = Request.Builder()
            .url("https://${pairing.host}/api/android/config")
            .header("Authorization", "Bearer ${pairing.token}")
            .get()
            .build()
        http.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IOException("Config fetch failed (HTTP ${response.code})")
            }
            val policy = DevicePolicy.fromConfigJson(Json.parseObject(text))
            NexusBus.policy = policy
            return policy
        }
    }

    /**
     * Best-effort server-side revoke: POST /api/android/revoke.
     * Local unpairing happens regardless of the outcome.
     */
    fun revoke(pairing: TokenStore.Pairing): Boolean {
        return try {
            val request = Request.Builder()
                .url("https://${pairing.host}/api/android/revoke")
                .header("Authorization", "Bearer ${pairing.token}")
                .post("{}".toRequestBody(JSON_MEDIA))
                .build()
            http.newCall(request).execute().use { it.isSuccessful }
        } catch (e: Exception) {
            false
        }
    }
}
