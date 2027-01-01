package com.nexus.companion

import java.util.concurrent.CopyOnWriteArrayList

/** Overlay / driver states shared by the service, overlay and UI. */
enum class DriverState {
    IDLE,
    WORKING,
    PAUSED,
    TAKEOVER,
    DONE,
    STOPPED,
}

/**
 * In-process singleton bus. RAM only: policy, driver state and callbacks
 * live here and die with the process, which is exactly the thin-shell rule.
 * The accessibility service registers as command executor, the overlay
 * service registers as overlay controller, the WS client sends events.
 */
object NexusBus {

    /** Implemented by NexusAccessibilityService. Runs on a worker thread. */
    interface CommandExecutor {
        fun execute(command: DeviceCommand): Map<String, Any?>
    }

    /** Implemented by OverlayService. Implementations post to main thread. */
    interface OverlayController {
        fun setOverlayState(state: DriverState, label: String?)
        fun showTapRipple(x: Int, y: Int)
        fun clearOverlay()
    }

    @Volatile
    var policy: DevicePolicy = DevicePolicy()

    @Volatile
    var driverState: DriverState = DriverState.IDLE

    @Volatile
    var driverLabel: String? = null

    @Volatile
    var wsConnected: Boolean = false

    @Volatile
    var commandExecutor: CommandExecutor? = null

    @Volatile
    var overlayController: OverlayController? = null

    private val stateListeners = CopyOnWriteArrayList<(DriverState, String?) -> Unit>()

    fun addStateListener(listener: (DriverState, String?) -> Unit) {
        stateListeners.add(listener)
    }

    fun removeStateListener(listener: (DriverState, String?) -> Unit) {
        stateListeners.remove(listener)
    }

    /** Local state change (pill buttons, volume-down kill, connect). */
    fun setLocalState(state: DriverState, label: String? = null, notifyServer: Boolean = true) {
        driverState = state
        driverLabel = label
        overlayController?.setOverlayState(state, label)
        stateListeners.forEach { runCatching { it(state, label) } }
        if (notifyServer) {
            val eventName = when (state) {
                DriverState.PAUSED -> "USER_PAUSED"
                DriverState.TAKEOVER -> "USER_TAKEOVER"
                DriverState.STOPPED -> "USER_STOPPED"
                DriverState.WORKING, DriverState.IDLE -> "USER_RESUMED"
                DriverState.DONE -> null
            }
            if (eventName != null) DeviceClient.sendEvent(eventName, label)
        }
    }

    /** Server-driven overlay state (set_overlay_state command). */
    fun setServerOverlayState(state: DriverState, label: String?) {
        // A user stop/pause wins over the server until the user resumes
        // from the pill or the app; never let the server silently undo it.
        if (driverState == DriverState.STOPPED ||
            driverState == DriverState.PAUSED ||
            driverState == DriverState.TAKEOVER
        ) {
            return
        }
        driverState = state
        driverLabel = label
        overlayController?.setOverlayState(state, label)
        stateListeners.forEach { runCatching { it(state, label) } }
    }

    /** True when commands may run right now. */
    fun commandsAllowed(): Boolean =
        driverState != DriverState.PAUSED &&
            driverState != DriverState.TAKEOVER &&
            driverState != DriverState.STOPPED

    fun blockedReasonCode(): String = when (driverState) {
        DriverState.PAUSED -> "USER_PAUSED"
        DriverState.TAKEOVER -> "HUMAN_TAKEOVER_REQUIRED"
        DriverState.STOPPED -> "USER_STOPPED"
        else -> "DRIVER_UNAVAILABLE"
    }
}
