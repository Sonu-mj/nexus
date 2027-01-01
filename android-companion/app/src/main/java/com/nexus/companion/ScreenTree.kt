package com.nexus.companion

/**
 * Pure screen-tree model + compaction. The accessibility service flattens
 * the live node tree into [RawNode]s (pre-order); [ScreenTreeCompactor]
 * drops noise, redacts passwords, caps the count and assigns stable refs
 * (a1, a2, ...). [RawNode.sourceIndex] links a compacted node back to the
 * live AccessibilityNodeInfo the service cached for click/type actions.
 * No Android types here: fully unit-testable on the JVM.
 */
data class RawNode(
    val sourceIndex: Int,
    val className: String?,
    val text: String?,
    val contentDescription: String?,
    /** [left, top, right, bottom] in screen pixels. */
    val bounds: List<Int>,
    val clickable: Boolean,
    val editable: Boolean,
    val scrollable: Boolean,
    val password: Boolean,
    val packageName: String?,
)

data class CompactNode(
    val ref: String,
    val sourceIndex: Int,
    val className: String?,
    val role: String,
    val text: String?,
    val contentDescription: String?,
    val bounds: List<Int>,
    val clickable: Boolean,
    val editable: Boolean,
    val scrollable: Boolean,
    val password: Boolean,
    val packageName: String?,
) {
    fun toJsonMap(): Map<String, Any?> = linkedMapOf(
        "ref" to ref,
        "className" to className,
        "role" to role,
        "text" to text,
        "contentDescription" to contentDescription,
        "bounds" to bounds,
        "clickable" to clickable,
        "editable" to editable,
        "scrollable" to scrollable,
        "password" to password,
        "packageName" to packageName,
    )
}

object ScreenTreeCompactor {
    const val REDACTED_PASSWORD = "[REDACTED_PASSWORD]"
    private const val MAX_TEXT_LENGTH = 200

    /**
     * Keep nodes that carry meaning for an agent: visible text/description,
     * or an interaction affordance (clickable / editable / scrollable).
     * Password fields keep their presence and bounds but never their text.
     */
    fun compact(raw: List<RawNode>, maxNodes: Int): List<CompactNode> {
        val cap = maxNodes.coerceAtLeast(1)
        val out = mutableListOf<CompactNode>()
        for (node in raw) {
            if (out.size >= cap) break
            val text = clean(node.text)
            val description = clean(node.contentDescription)
            val meaningful = text != null || description != null ||
                node.clickable || node.editable || node.scrollable
            if (!meaningful) continue
            // Zero-size invisible nodes are noise unless they are editable.
            val width = node.bounds.getOrElse(2) { 0 } - node.bounds.getOrElse(0) { 0 }
            val height = node.bounds.getOrElse(3) { 0 } - node.bounds.getOrElse(1) { 0 }
            if ((width <= 0 || height <= 0) && !node.editable) continue
            out.add(
                CompactNode(
                    ref = "a${out.size + 1}",
                    sourceIndex = node.sourceIndex,
                    className = node.className,
                    role = roleFor(node),
                    text = if (node.password) {
                        if (text == null) null else REDACTED_PASSWORD
                    } else {
                        text
                    },
                    contentDescription = description,
                    bounds = node.bounds,
                    clickable = node.clickable,
                    editable = node.editable,
                    scrollable = node.scrollable,
                    password = node.password,
                    packageName = node.packageName,
                ),
            )
        }
        return out
    }

    fun roleFor(node: RawNode): String {
        if (node.password) return "password"
        if (node.editable) return "textfield"
        val simple = node.className?.substringAfterLast('.')?.lowercase() ?: ""
        return when {
            "button" in simple -> "button"
            "edittext" in simple || "textfield" in simple -> "textfield"
            "checkbox" in simple -> "checkbox"
            "switch" in simple || "toggle" in simple -> "switch"
            "radio" in simple -> "radio"
            "image" in simple -> "image"
            "seekbar" in simple || "slider" in simple -> "slider"
            "progressbar" in simple -> "progress"
            "recyclerview" in simple || "listview" in simple ||
                "scrollview" in simple -> "scrollable"
            node.scrollable -> "scrollable"
            node.clickable -> "clickable"
            else -> "text"
        }
    }

    private fun clean(value: String?): String? {
        val trimmed = value?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        return if (trimmed.length > MAX_TEXT_LENGTH) {
            trimmed.substring(0, MAX_TEXT_LENGTH)
        } else {
            trimmed
        }
    }
}
