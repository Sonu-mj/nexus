package com.nexus.companion

/**
 * Wire protocol v1 between the Worker and this device.
 *
 * Inbound:  {"type":"command","id":"...","action":"get_screen_tree","payload":{...}}
 * Outbound: {"type":"command-result","id":"...","ok":true,"result":{...}}
 *           {"type":"command-result","id":"...","ok":false,
 *            "error":"human readable","code":"HUMAN_TAKEOVER_REQUIRED"}
 * Plus {"type":"ping"} heartbeats, a {"type":"hello",...} on connect and
 * {"type":"event","event":"USER_STOPPED",...} for local user actions.
 * Pure Kotlin: unit-testable on the JVM.
 */
data class DeviceCommand(
    val id: String,
    val action: String,
    val payload: Map<String, Any?>,
)

class CommandException(val code: String, message: String) : Exception(message)

object CommandCodec {
    const val PROTOCOL_VERSION = 1

    val ACTIONS: Set<String> = setOf(
        "get_screen_tree",
        "open_url",
        "launch_app",
        "click_ref",
        "click_xy",
        "type_ref",
        "scroll",
        "global_action",
        "wait_for",
        "set_overlay_state",
    )

    val CAPABILITIES: List<String> = listOf(
        "screen_tree",
        "click",
        "type",
        "scroll",
        "launch_app",
        "open_url",
        "global_action",
        "overlay",
        "wait_for",
    )

    /** Returns null for non-command frames (ping/pong/unknown types). */
    fun parseCommand(text: String): DeviceCommand? {
        val root = try {
            Json.parseObject(text)
        } catch (e: Exception) {
            throw CommandException("BAD_JSON", "Frame is not valid JSON: ${e.message}")
        }
        if (root.stringOrNull("type") != "command") return null
        val id = root.stringOrNull("id")?.takeIf { it.isNotBlank() }
            ?: throw CommandException("BAD_COMMAND", "Command is missing an id")
        val action = root.stringOrNull("action")?.takeIf { it.isNotBlank() }
            ?: throw CommandException("BAD_COMMAND", "Command is missing an action")
        if (action !in ACTIONS) {
            throw CommandException("UNKNOWN_ACTION", "Unknown action: $action")
        }
        return DeviceCommand(
            id = id,
            action = action,
            payload = root.objectOrNull("payload") ?: emptyMap(),
        )
    }

    fun okResult(id: String, result: Map<String, Any?>): String = Json.stringify(
        linkedMapOf<String, Any?>(
            "type" to "command-result",
            "id" to id,
            "ok" to true,
            "result" to result,
        ),
    )

    fun errorResult(id: String, code: String, message: String): String = Json.stringify(
        linkedMapOf<String, Any?>(
            "type" to "command-result",
            "id" to id,
            "ok" to false,
            "error" to message,
            "code" to code,
        ),
    )

    fun ping(): String = Json.stringify(linkedMapOf<String, Any?>("type" to "ping"))

    fun hello(deviceId: String?, label: String, versionName: String): String =
        Json.stringify(
            linkedMapOf<String, Any?>(
                "type" to "hello",
                "device" to "android",
                "deviceId" to deviceId,
                "label" to label,
                "version" to versionName,
                "protocol" to PROTOCOL_VERSION,
                "capabilities" to CAPABILITIES,
            ),
        )

    fun event(name: String, detail: String? = null): String = Json.stringify(
        linkedMapOf<String, Any?>(
            "type" to "event",
            "event" to name,
            "detail" to detail,
        ),
    )
}
