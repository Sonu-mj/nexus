package com.nexus.companion

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/**
 * WebSocket client to wss://<host>/api/device/ws?device=android with
 * Authorization: Bearer <device token> and the nexus-device subprotocol.
 * TLS + host-locked. Heartbeat ping frames, exponential-backoff reconnect,
 * and an execution timeout guard per command (policy stepTimeoutMs,
 * default 8s): a late result is dropped, never sent twice.
 */
object DeviceClient {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val commandExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "nexus-command").apply { isDaemon = true }
    }
    private val ioExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "nexus-io").apply { isDaemon = true }
    }

    @Volatile
    private var webSocket: WebSocket? = null

    @Volatile
    private var shouldRun: Boolean = false

    @Volatile
    private var pairing: TokenStore.Pairing? = null

    @Volatile
    private var reconnectAttempt: Int = 0

    @Volatile
    private var appContext: Context? = null

    private val heartbeat = object : Runnable {
        override fun run() {
            if (!shouldRun) return
            webSocket?.send(CommandCodec.ping())
            mainHandler.postDelayed(this, HEARTBEAT_MS)
        }
    }

    fun connect(context: Context) {
        appContext = context.applicationContext
        val loaded = TokenStore.load(context) ?: return
        pairing = loaded
        if (shouldRun && webSocket != null) return
        shouldRun = true
        reconnectAttempt = 0
        openSocket()
        mainHandler.removeCallbacks(heartbeat)
        mainHandler.postDelayed(heartbeat, HEARTBEAT_MS)
    }

    fun disconnect() {
        shouldRun = false
        mainHandler.removeCallbacks(heartbeat)
        webSocket?.close(1000, "driver disconnected")
        webSocket = null
        NexusBus.wsConnected = false
    }

    fun isRunning(): Boolean = shouldRun

    fun sendEvent(name: String, detail: String? = null) {
        webSocket?.send(CommandCodec.event(name, detail))
    }

    private fun openSocket() {
        val current = pairing ?: return
        if (current.host !in TokenStore.ALLOWED_HOSTS) return
        val request = Request.Builder()
            .url("wss://${current.host}/api/device/ws?device=android")
            .header("Authorization", "Bearer ${current.token}")
            .header("Sec-WebSocket-Protocol", "nexus-device")
            .build()
        webSocket = ApiClient.http.newWebSocket(request, Listener())
    }

    private fun scheduleReconnect() {
        if (!shouldRun) return
        val delayMs = minOf(
            MAX_BACKOFF_MS,
            BASE_BACKOFF_MS shl minOf(reconnectAttempt, 5),
        )
        reconnectAttempt++
        mainHandler.postDelayed({
            if (shouldRun) openSocket()
        }, delayMs)
    }

    private class Listener : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            NexusBus.wsConnected = true
            reconnectAttempt = 0
            val current = pairing
            webSocket.send(
                CommandCodec.hello(
                    deviceId = current?.deviceId,
                    label = ApiClient.deviceLabel(),
                    versionName = BuildConfig.VERSION_NAME,
                ),
            )
            // Refresh policy into RAM on every (re)connect.
            if (current != null) {
                ioExecutor.execute {
                    runCatching { ApiClient.fetchConfig(current) }
                }
            }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val command = try {
                CommandCodec.parseCommand(text)
            } catch (e: CommandException) {
                // No id to answer to for unparseable frames; report as event.
                webSocket.send(CommandCodec.event("BAD_FRAME", e.code))
                return
            } ?: return // ping/pong/other frame types need no reply
            runCommand(webSocket, command)
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            NexusBus.wsConnected = false
            if (DeviceClient.webSocket === webSocket) DeviceClient.webSocket = null
            scheduleReconnect()
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            NexusBus.wsConnected = false
            if (DeviceClient.webSocket === webSocket) DeviceClient.webSocket = null
            scheduleReconnect()
        }
    }

    private fun runCommand(socket: WebSocket, command: DeviceCommand) {
        val responded = AtomicBoolean(false)
        fun respond(frame: String) {
            if (responded.compareAndSet(false, true)) socket.send(frame)
        }

        // set_overlay_state and escape hatches stay available while paused;
        // everything else is refused with the local user's state as code.
        val alwaysAllowed = command.action == "set_overlay_state" ||
            command.action == "global_action"
        if (!alwaysAllowed && !NexusBus.commandsAllowed()) {
            respond(
                CommandCodec.errorResult(
                    command.id,
                    NexusBus.blockedReasonCode(),
                    "Driver is ${NexusBus.driverState.name.lowercase()} by the user on the device",
                ),
            )
            return
        }
        val executor = NexusBus.commandExecutor
        if (executor == null) {
            respond(
                CommandCodec.errorResult(
                    command.id,
                    "ACCESSIBILITY_OFF",
                    "Accessibility service is not enabled on the device",
                ),
            )
            return
        }

        val timeoutMs = NexusBus.policy.stepTimeoutMs
        val timeout = Runnable {
            respond(
                CommandCodec.errorResult(
                    command.id,
                    "TIMEOUT",
                    "Command ${command.action} exceeded ${timeoutMs}ms",
                ),
            )
        }
        mainHandler.postDelayed(timeout, timeoutMs)
        commandExecutor.execute {
            try {
                val result = executor.execute(command)
                respond(CommandCodec.okResult(command.id, result))
            } catch (e: CommandException) {
                respond(CommandCodec.errorResult(command.id, e.code, e.message ?: e.code))
            } catch (e: Exception) {
                respond(
                    CommandCodec.errorResult(
                        command.id,
                        "EXECUTION_FAILED",
                        e.message ?: e.javaClass.simpleName,
                    ),
                )
            } finally {
                mainHandler.removeCallbacks(timeout)
            }
        }
    }

    private const val HEARTBEAT_MS = 25_000L
    private const val BASE_BACKOFF_MS = 1_000L
    private const val MAX_BACKOFF_MS = 30_000L
}
