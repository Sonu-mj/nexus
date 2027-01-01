package com.nexus.companion

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Device driver: executes protocol-v1 commands against the live screen.
 *
 * Safety rules enforced here, regardless of what the server asks:
 *  - Blocked foreground package (banking/authenticator/password manager
 *    or server policy): no tree, no click, no typing. The result is
 *    HUMAN_TAKEOVER_REQUIRED so the cloud hands control back to the user.
 *  - Our own package: minimal tree, overlay off, no actions. Never trap
 *    the user inside the companion or Settings.
 *  - Password field text is redacted in the tree (ScreenTreeCompactor).
 *  - Volume Down while the driver is active: instant user stop.
 */
class NexusAccessibilityService : AccessibilityService(), NexusBus.CommandExecutor {

    /** Live nodes from the most recent get_screen_tree, by ref. RAM only. */
    @Volatile
    private var refNodes: Map<String, AccessibilityNodeInfo> = emptyMap()

    override fun onServiceConnected() {
        super.onServiceConnected()
        NexusBus.commandExecutor = this
    }

    override fun onDestroy() {
        if (NexusBus.commandExecutor === this) NexusBus.commandExecutor = null
        refNodes = emptyMap()
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Foreground changes into a blocked app flip the overlay to amber
        // takeover so the user sees why the agent stopped.
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            val pkg = event.packageName?.toString()
            if (NexusBus.policy.isBlocked(pkg) &&
                NexusBus.driverState == DriverState.WORKING
            ) {
                NexusBus.overlayController?.setOverlayState(
                    DriverState.TAKEOVER,
                    "Blocked app: your turn",
                )
            }
        }
    }

    override fun onInterrupt() = Unit

    override fun onKeyEvent(event: KeyEvent): Boolean {
        val driverActive = NexusBus.driverState == DriverState.WORKING ||
            NexusBus.driverState == DriverState.PAUSED ||
            NexusBus.driverState == DriverState.TAKEOVER
        if (driverActive &&
            event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN &&
            event.action == KeyEvent.ACTION_DOWN
        ) {
            NexusBus.setLocalState(DriverState.STOPPED, "Stopped with Volume Down")
            NexusBus.overlayController?.clearOverlay()
            return true // consume: this press is the kill switch, not volume
        }
        return super.onKeyEvent(event)
    }

    // ------------------------------------------------------------------
    // Command dispatch (worker thread)
    // ------------------------------------------------------------------

    override fun execute(command: DeviceCommand): Map<String, Any?> {
        val payload = command.payload
        return when (command.action) {
            "get_screen_tree" -> getScreenTree()
            "open_url" -> openUrl(payload.stringOrNull("url"))
            "launch_app" -> launchApp(payload.stringOrNull("packageName")
                ?: payload.stringOrNull("package"))
            "click_ref" -> clickRef(payload.stringOrNull("ref"))
            "click_xy" -> clickXy(payload.intOrNull("x"), payload.intOrNull("y"))
            "type_ref" -> typeRef(
                ref = payload.stringOrNull("ref"),
                text = payload.stringOrNull("text") ?: "",
                submit = payload.boolOrNull("submit") ?: false,
            )
            "scroll" -> scroll(payload.stringOrNull("direction") ?: "down")
            "global_action" -> globalAction(payload.stringOrNull("action"))
            "wait_for" -> waitFor(payload)
            "set_overlay_state" -> setOverlayState(payload)
            else -> throw CommandException("UNKNOWN_ACTION", "Unknown action: ${command.action}")
        }
    }

    private fun foregroundPackage(): String? =
        rootInActiveWindow?.packageName?.toString()

    /** Throws HUMAN_TAKEOVER_REQUIRED / OWN_APP when interaction is barred. */
    private fun requireInteractable() {
        val pkg = foregroundPackage()
        if (NexusBus.policy.isOwnPackage(pkg)) {
            throw CommandException(
                "OWN_APP",
                "NEXUS Companion is in the foreground; the user is in control",
            )
        }
        if (NexusBus.policy.isBlocked(pkg)) {
            NexusBus.overlayController?.setOverlayState(
                DriverState.TAKEOVER,
                "Blocked app: your turn",
            )
            throw CommandException(
                "HUMAN_TAKEOVER_REQUIRED",
                "Foreground app $pkg is blocked by policy; human takeover required",
            )
        }
    }

    // ------------------------------------------------------------------
    // Actions
    // ------------------------------------------------------------------

    private fun getScreenTree(): Map<String, Any?> {
        val root = rootInActiveWindow
            ?: throw CommandException("NO_WINDOW", "No active window to read")
        val pkg = root.packageName?.toString()
        if (NexusBus.policy.isOwnPackage(pkg)) {
            NexusBus.overlayController?.setOverlayState(DriverState.IDLE, null)
            return linkedMapOf(
                "tree" to linkedMapOf<String, Any?>(
                    "packageName" to pkg,
                    "ownApp" to true,
                    "nodes" to emptyList<Any?>(),
                ),
            )
        }
        if (NexusBus.policy.isBlocked(pkg)) {
            NexusBus.overlayController?.setOverlayState(
                DriverState.TAKEOVER,
                "Blocked app: your turn",
            )
            throw CommandException(
                "HUMAN_TAKEOVER_REQUIRED",
                "Foreground app $pkg is blocked by policy; human takeover required",
            )
        }

        val policy = NexusBus.policy
        val raw = mutableListOf<RawNode>()
        val live = mutableListOf<AccessibilityNodeInfo>()
        // Iterative pre-order walk, capped well above the compacted limit.
        val stack = ArrayDeque<AccessibilityNodeInfo>()
        stack.addLast(root)
        val rawCap = policy.maxTreeNodes * 8
        while (stack.isNotEmpty() && raw.size < rawCap) {
            val node = stack.removeLast()
            val bounds = Rect()
            node.getBoundsInScreen(bounds)
            raw.add(
                RawNode(
                    sourceIndex = live.size,
                    className = node.className?.toString(),
                    text = node.text?.toString(),
                    contentDescription = node.contentDescription?.toString(),
                    bounds = listOf(bounds.left, bounds.top, bounds.right, bounds.bottom),
                    clickable = node.isClickable,
                    editable = node.isEditable,
                    scrollable = node.isScrollable,
                    password = node.isPassword,
                    packageName = node.packageName?.toString(),
                ),
            )
            live.add(node)
            for (i in node.childCount - 1 downTo 0) {
                node.getChild(i)?.let { stack.addLast(it) }
            }
        }

        val compacted = ScreenTreeCompactor.compact(raw, policy.maxTreeNodes)
        refNodes = compacted.associate { it.ref to live[it.sourceIndex] }
        return linkedMapOf(
            "tree" to linkedMapOf<String, Any?>(
                "packageName" to pkg,
                "nodes" to compacted.map { it.toJsonMap() },
                "truncated" to (raw.size >= rawCap || compacted.size >= policy.maxTreeNodes),
            ),
        )
    }

    private fun openUrl(url: String?): Map<String, Any?> {
        if (url.isNullOrBlank()) throw CommandException("BAD_PAYLOAD", "url is required")
        val uri = Uri.parse(url)
        if (uri.scheme != "https" && uri.scheme != "http") {
            throw CommandException("BAD_PAYLOAD", "Only http/https URLs can be opened")
        }
        val intent = Intent(Intent.ACTION_VIEW, uri)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            startActivity(intent)
            linkedMapOf("opened" to url)
        } catch (e: Exception) {
            throw CommandException("OPEN_FAILED", "No app can open $url")
        }
    }

    private fun launchApp(packageName: String?): Map<String, Any?> {
        if (packageName.isNullOrBlank()) {
            throw CommandException("BAD_PAYLOAD", "packageName is required")
        }
        if (NexusBus.policy.isBlocked(packageName)) {
            throw CommandException(
                "HUMAN_TAKEOVER_REQUIRED",
                "App $packageName is blocked by policy; human takeover required",
            )
        }
        val intent = packageManager.getLaunchIntentForPackage(packageName)
            ?: throw CommandException("APP_NOT_FOUND", "No launchable app: $packageName")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivity(intent)
        return linkedMapOf("launched" to packageName)
    }

    private fun nodeForRef(ref: String?): AccessibilityNodeInfo {
        if (ref.isNullOrBlank()) throw CommandException("BAD_PAYLOAD", "ref is required")
        return refNodes[ref]
            ?: throw CommandException(
                "STALE_REF",
                "Ref $ref is unknown; call get_screen_tree again",
            )
    }

    private fun clickRef(ref: String?): Map<String, Any?> {
        requireInteractable()
        val node = nodeForRef(ref)
        // Prefer a semantic click on the node or its clickable ancestor.
        var candidate: AccessibilityNodeInfo? = node
        var hops = 0
        while (candidate != null && hops < 6) {
            if (candidate.isClickable &&
                candidate.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            ) {
                rippleAt(candidate)
                return linkedMapOf("clicked" to ref, "via" to "action")
            }
            candidate = candidate.parent
            hops++
        }
        // Fallback: gesture tap at the node centre.
        val bounds = Rect()
        node.getBoundsInScreen(bounds)
        if (bounds.width() <= 0 || bounds.height() <= 0) {
            throw CommandException("NOT_CLICKABLE", "Ref $ref has no on-screen bounds")
        }
        tap(bounds.centerX(), bounds.centerY())
        return linkedMapOf("clicked" to ref, "via" to "gesture")
    }

    private fun clickXy(x: Int?, y: Int?): Map<String, Any?> {
        requireInteractable()
        if (x == null || y == null || x < 0 || y < 0) {
            throw CommandException("BAD_PAYLOAD", "x and y must be non-negative")
        }
        tap(x, y)
        return linkedMapOf("clicked" to listOf(x, y), "via" to "gesture")
    }

    private fun typeRef(ref: String?, text: String, submit: Boolean): Map<String, Any?> {
        requireInteractable()
        val node = nodeForRef(ref)
        if (node.isPassword) {
            throw CommandException(
                "HUMAN_TAKEOVER_REQUIRED",
                "Refusing to type into a password field; human takeover required",
            )
        }
        node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        val args = Bundle().apply {
            putCharSequence(
                AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                text,
            )
        }
        val typed = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        if (!typed) {
            throw CommandException("TYPE_FAILED", "Could not set text on ref $ref")
        }
        var submitted = false
        if (submit && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            submitted = node.performAction(
                AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id,
            )
        }
        // Pre-API-30 has no IME-enter accessibility action and key events
        // cannot be injected safely; report submitted=false honestly.
        return linkedMapOf(
            "typed" to true,
            "submitted" to submitted,
            "length" to text.length,
        )
    }

    private fun scroll(direction: String): Map<String, Any?> {
        requireInteractable()
        val dir = direction.lowercase()
        if (dir !in setOf("up", "down", "left", "right")) {
            throw CommandException("BAD_PAYLOAD", "direction must be up/down/left/right")
        }
        val forward = dir == "down" || dir == "right"
        val scrollable = findScrollable(rootInActiveWindow)
        if (scrollable != null) {
            val action = if (forward) {
                AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
            } else {
                AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
            }
            if (scrollable.performAction(action)) {
                return linkedMapOf("scrolled" to dir, "via" to "action")
            }
        }
        // Gesture fallback: swipe opposite to the content direction.
        val metrics = resources.displayMetrics
        val cx = metrics.widthPixels / 2f
        val cy = metrics.heightPixels / 2f
        val dx = metrics.widthPixels * 0.35f
        val dy = metrics.heightPixels * 0.35f
        val (x1, y1, x2, y2) = when (dir) {
            "down" -> listOf(cx, cy + dy, cx, cy - dy)
            "up" -> listOf(cx, cy - dy, cx, cy + dy)
            "right" -> listOf(cx + dx, cy, cx - dx, cy)
            else -> listOf(cx - dx, cy, cx + dx, cy)
        }
        swipe(x1, y1, x2, y2)
        return linkedMapOf("scrolled" to dir, "via" to "gesture")
    }

    private fun findScrollable(root: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        if (root == null) return null
        val stack = ArrayDeque<AccessibilityNodeInfo>()
        stack.addLast(root)
        var visited = 0
        while (stack.isNotEmpty() && visited < 500) {
            val node = stack.removeLast()
            visited++
            if (node.isScrollable) return node
            for (i in node.childCount - 1 downTo 0) {
                node.getChild(i)?.let { stack.addLast(it) }
            }
        }
        return null
    }

    private fun globalAction(action: String?): Map<String, Any?> {
        val code = when (action?.uppercase()) {
            "BACK" -> GLOBAL_ACTION_BACK
            "HOME" -> GLOBAL_ACTION_HOME
            "RECENTS" -> GLOBAL_ACTION_RECENTS
            else -> throw CommandException(
                "BAD_PAYLOAD",
                "action must be BACK, HOME or RECENTS",
            )
        }
        val done = performGlobalAction(code)
        if (!done) throw CommandException("GLOBAL_ACTION_FAILED", "Global action failed")
        return linkedMapOf("globalAction" to action.uppercase())
    }

    private fun waitFor(payload: Map<String, Any?>): Map<String, Any?> {
        val timeoutMs = (payload.longOrNull("timeoutMs")
            ?: payload.longOrNull("ms")
            ?: NexusBus.policy.stepTimeoutMs)
            .coerceIn(0L, 60_000L)
        val wantedText = payload.stringOrNull("text")
        val wantedPackage = payload.stringOrNull("packageName")
            ?: payload.stringOrNull("package")
        if (wantedText == null && wantedPackage == null) {
            Thread.sleep(timeoutMs)
            return linkedMapOf("waitedMs" to timeoutMs)
        }
        val deadline = System.currentTimeMillis() + timeoutMs
        while (true) {
            val pkg = foregroundPackage()
            val packageOk = wantedPackage == null || pkg == wantedPackage
            val textOk = wantedText == null || screenContainsText(wantedText)
            if (packageOk && textOk) {
                return linkedMapOf(
                    "matched" to true,
                    "packageName" to pkg,
                )
            }
            if (System.currentTimeMillis() >= deadline) {
                throw CommandException(
                    "WAIT_TIMEOUT",
                    "Condition not met within ${timeoutMs}ms",
                )
            }
            Thread.sleep(250)
        }
    }

    private fun screenContainsText(needle: String): Boolean {
        val root = rootInActiveWindow ?: return false
        if (NexusBus.policy.isBlocked(root.packageName?.toString())) return false
        val stack = ArrayDeque<AccessibilityNodeInfo>()
        stack.addLast(root)
        var visited = 0
        while (stack.isNotEmpty() && visited < 1_000) {
            val node = stack.removeLast()
            visited++
            if (!node.isPassword) {
                val text = node.text?.toString()
                val desc = node.contentDescription?.toString()
                if ((text != null && needle in text) ||
                    (desc != null && needle in desc)
                ) {
                    return true
                }
            }
            for (i in node.childCount - 1 downTo 0) {
                node.getChild(i)?.let { stack.addLast(it) }
            }
        }
        return false
    }

    private fun setOverlayState(payload: Map<String, Any?>): Map<String, Any?> {
        val stateName = payload.stringOrNull("state")?.lowercase()
            ?: throw CommandException("BAD_PAYLOAD", "state is required")
        val state = when (stateName) {
            "working" -> DriverState.WORKING
            "takeover", "human_takeover" -> DriverState.TAKEOVER
            "done" -> DriverState.DONE
            "paused" -> DriverState.PAUSED
            "idle", "off", "hidden" -> DriverState.IDLE
            else -> throw CommandException("BAD_PAYLOAD", "Unknown overlay state: $stateName")
        }
        NexusBus.setServerOverlayState(state, payload.stringOrNull("label"))
        return linkedMapOf("overlayState" to stateName)
    }

    // ------------------------------------------------------------------
    // Gestures
    // ------------------------------------------------------------------

    private fun rippleAt(node: AccessibilityNodeInfo) {
        val bounds = Rect()
        node.getBoundsInScreen(bounds)
        NexusBus.overlayController?.showTapRipple(bounds.centerX(), bounds.centerY())
    }

    private fun tap(x: Int, y: Int) {
        NexusBus.overlayController?.showTapRipple(x, y)
        val path = Path().apply { moveTo(x.toFloat(), y.toFloat()) }
        dispatch(path, durationMs = 60)
    }

    private fun swipe(x1: Float, y1: Float, x2: Float, y2: Float) {
        val path = Path().apply {
            moveTo(x1, y1)
            lineTo(x2, y2)
        }
        dispatch(path, durationMs = 300)
    }

    private fun dispatch(path: Path, durationMs: Long) {
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, durationMs))
            .build()
        val latch = CountDownLatch(1)
        var completed = false
        val accepted = dispatchGesture(
            gesture,
            object : GestureResultCallback() {
                override fun onCompleted(gestureDescription: GestureDescription?) {
                    completed = true
                    latch.countDown()
                }

                override fun onCancelled(gestureDescription: GestureDescription?) {
                    latch.countDown()
                }
            },
            null,
        )
        if (!accepted) throw CommandException("GESTURE_FAILED", "Gesture was rejected")
        latch.await(2, TimeUnit.SECONDS)
        if (!completed) throw CommandException("GESTURE_FAILED", "Gesture did not complete")
    }
}
