package com.nexus.companion

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.browser.customtabs.CustomTabsIntent
import java.util.concurrent.Executors

/**
 * Native dark UI, built programmatically (no layout XML to drift).
 * Status, pairing (deep link or manual 6-character code), permission
 * checklist, connect/disconnect driver, open NEXUS, revoke/unpair.
 * The only thing this screen persists is via TokenStore (encrypted token).
 */
class MainActivity : ComponentActivity() {

    private val io = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "nexus-ui-io").apply { isDaemon = true }
    }

    private lateinit var statusView: TextView
    private lateinit var detailView: TextView
    private lateinit var codeInput: EditText
    private lateinit var pairButton: Button
    private lateinit var connectButton: Button
    private lateinit var accessibilityRow: TextView
    private lateinit var overlayRow: TextView
    private lateinit var notificationRow: TextView

    private val stateListener: (DriverState, String?) -> Unit = { _, _ ->
        runOnUiThread { refresh() }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildUi())
        NexusBus.addStateListener(stateListener)
        handlePairingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handlePairingIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    override fun onDestroy() {
        NexusBus.removeStateListener(stateListener)
        super.onDestroy()
    }

    // ------------------------------------------------------------------
    // Pairing
    // ------------------------------------------------------------------

    private fun handlePairingIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme != "nexus" || data.host != "pair") return
        val code = data.getQueryParameter("code")?.trim()?.uppercase()
        val host = data.getQueryParameter("host") ?: TokenStore.DEFAULT_HOST
        if (host !in TokenStore.ALLOWED_HOSTS) {
            toast("Pairing link host is not allowed")
            return
        }
        if (code.isNullOrBlank()) return
        codeInput.setText(code)
        startPairing(code, host)
    }

    private fun startPairing(code: String, host: String = TokenStore.DEFAULT_HOST) {
        val cleaned = code.trim().uppercase()
        if (cleaned.length != 6) {
            toast("Enter the 6-character pairing code")
            return
        }
        pairButton.isEnabled = false
        detailView.text = "Pairing with $host..."
        io.execute {
            try {
                val pairing = ApiClient.pairComplete(host, cleaned)
                TokenStore.save(this, pairing.token, pairing.deviceId, pairing.host)
                runCatching { ApiClient.fetchConfig(pairing) }
                runOnUiThread {
                    pairButton.isEnabled = true
                    toast("Paired")
                    refresh()
                    maybeStartDriver()
                }
            } catch (e: Exception) {
                runOnUiThread {
                    pairButton.isEnabled = true
                    detailView.text = "Pairing failed: ${e.message}"
                    refresh()
                }
            }
        }
    }

    private fun revokeAndUnpair() {
        val pairing = TokenStore.load(this)
        OverlayService.stop(this)
        DeviceClient.disconnect()
        NexusBus.setLocalState(DriverState.IDLE, null, notifyServer = false)
        if (pairing == null) {
            refresh()
            return
        }
        detailView.text = "Revoking device token..."
        io.execute {
            val revoked = ApiClient.revoke(pairing)
            TokenStore.clear(this)
            runOnUiThread {
                toast(if (revoked) "Revoked and unpaired" else "Unpaired on this device")
                refresh()
            }
        }
    }

    // ------------------------------------------------------------------
    // Driver connect / disconnect
    // ------------------------------------------------------------------

    private fun maybeStartDriver() {
        if (TokenStore.isPaired(this) && allPermissionsGranted()) {
            OverlayService.start(this)
        }
    }

    private fun toggleDriver() {
        if (DeviceClient.isRunning()) {
            OverlayService.stop(this)
            NexusBus.setLocalState(DriverState.IDLE, null, notifyServer = false)
            refresh()
            return
        }
        if (!TokenStore.isPaired(this)) {
            toast("Pair this device first")
            return
        }
        if (!allPermissionsGranted()) {
            toast("Grant the permissions below first")
            refresh()
            return
        }
        // User-initiated connect clears any earlier user stop.
        NexusBus.driverState = DriverState.IDLE
        OverlayService.start(this)
        refresh()
    }

    private fun openNexus() {
        val host = TokenStore.load(this)?.host ?: TokenStore.DEFAULT_HOST
        val url = Uri.parse("https://$host/")
        try {
            CustomTabsIntent.Builder()
                .setShowTitle(true)
                .build()
                .launchUrl(this, url)
        } catch (e: Exception) {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) }
        }
    }

    // ------------------------------------------------------------------
    // Permissions
    // ------------------------------------------------------------------

    private fun accessibilityEnabled(): Boolean {
        val expected = ComponentName(this, NexusAccessibilityService::class.java)
        val enabled = Settings.Secure.getString(
            contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
        ) ?: return false
        return enabled.split(':').any {
            ComponentName.unflattenFromString(it) == expected
        }
    }

    private fun overlayGranted(): Boolean = Settings.canDrawOverlays(this)

    private fun notificationsGranted(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun allPermissionsGranted(): Boolean =
        accessibilityEnabled() && overlayGranted() && notificationsGranted()

    private fun refresh() {
        if (!::statusView.isInitialized) return
        val pairing = TokenStore.load(this)
        val connected = DeviceClient.isRunning()
        statusView.text = when {
            pairing == null -> "Not paired"
            connected && NexusBus.wsConnected -> "Paired - Cloud Live"
            connected -> "Paired - Connecting..."
            else -> "Paired"
        }
        statusView.setTextColor(
            if (pairing != null && NexusBus.wsConnected) EMERALD else Color.WHITE,
        )
        detailView.text = when {
            pairing == null ->
                "Open NEXUS on the web, start Android pairing, then enter the " +
                    "6-character code or tap the pairing link."
            else -> buildString {
                append("Host: ${pairing.host}")
                pairing.deviceId?.let { append("\nDevice: $it") }
                append("\nDriver: ${NexusBus.driverState.name.lowercase()}")
                NexusBus.driverLabel?.let { append(" - $it") }
                append("\nPolicy: ${NexusBus.policy.approvalMode}, " +
                    "max ${NexusBus.policy.maxTreeNodes} nodes")
            }
        }
        connectButton.text = if (connected) "Disconnect driver" else "Connect driver"
        accessibilityRow.text = checklistLine(
            accessibilityEnabled(),
            "Accessibility service (screen + taps)",
        )
        overlayRow.text = checklistLine(overlayGranted(), "Display over other apps (overlay)")
        notificationRow.text = checklistLine(notificationsGranted(), "Notifications")
    }

    private fun checklistLine(granted: Boolean, label: String): String =
        (if (granted) "✓  " else "○  ") + label

    private fun toast(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    // ------------------------------------------------------------------
    // UI construction
    // ------------------------------------------------------------------

    private fun buildUi(): View {
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()

        fun textView(size: Float, color: Int, bold: Boolean = false): TextView =
            TextView(this).apply {
                textSize = size
                setTextColor(color)
                if (bold) setTypeface(typeface, Typeface.BOLD)
            }

        fun actionButton(label: String, primary: Boolean = false, onClick: () -> Unit): Button =
            Button(this).apply {
                text = label
                textSize = 15f
                isAllCaps = false
                setTextColor(if (primary) Color.rgb(4, 20, 24) else Color.WHITE)
                background = GradientDrawable().apply {
                    cornerRadius = dp(14).toFloat()
                    setColor(if (primary) CYAN else Color.rgb(22, 30, 40))
                    if (!primary) setStroke(dp(1), Color.rgb(45, 60, 78))
                }
                setPadding(dp(16), dp(12), dp(16), dp(12))
                setOnClickListener { onClick() }
            }

        fun fullWidth(view: View, topMargin: Int): LinearLayout.LayoutParams =
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { this.topMargin = dp(topMargin) }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BACKGROUND)
            setPadding(dp(24), dp(40), dp(24), dp(32))
        }

        root.addView(textView(26f, Color.WHITE, bold = true).apply { text = "NEXUS" })
        root.addView(
            textView(14f, MUTED).apply { text = "Android companion - thin shell" },
            fullWidth(root, 2),
        )

        statusView = textView(20f, Color.WHITE, bold = true)
        root.addView(statusView, fullWidth(root, 28))
        detailView = textView(14f, MUTED).apply { setLineSpacing(0f, 1.25f) }
        root.addView(detailView, fullWidth(root, 8))

        codeInput = EditText(this).apply {
            hint = "6-character code"
            setHintTextColor(MUTED)
            setTextColor(Color.WHITE)
            textSize = 20f
            gravity = Gravity.CENTER
            inputType = InputType.TYPE_CLASS_TEXT or
                InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            filters = arrayOf(InputFilter.LengthFilter(6), InputFilter.AllCaps())
            background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                setColor(Color.rgb(16, 23, 32))
                setStroke(dp(1), Color.rgb(45, 60, 78))
            }
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        root.addView(codeInput, fullWidth(root, 24))

        pairButton = actionButton("Pair", primary = true) {
            startPairing(codeInput.text.toString())
        }
        root.addView(pairButton, fullWidth(root, 12))

        root.addView(
            textView(16f, Color.WHITE, bold = true).apply { text = "Permissions" },
            fullWidth(root, 32),
        )
        accessibilityRow = textView(14f, Color.WHITE)
        overlayRow = textView(14f, Color.WHITE)
        notificationRow = textView(14f, Color.WHITE)
        root.addView(accessibilityRow, fullWidth(root, 10))
        root.addView(
            actionButton("Open Accessibility settings") {
                runCatching {
                    startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                }
            },
            fullWidth(root, 8),
        )
        root.addView(overlayRow, fullWidth(root, 16))
        root.addView(
            actionButton("Allow display over other apps") {
                runCatching {
                    startActivity(
                        Intent(
                            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:$packageName"),
                        ),
                    )
                }
            },
            fullWidth(root, 8),
        )
        root.addView(notificationRow, fullWidth(root, 16))
        root.addView(
            actionButton("Allow notifications") {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    !notificationsGranted()
                ) {
                    requestPermissions(
                        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                        REQUEST_NOTIFICATIONS,
                    )
                } else {
                    runCatching {
                        startActivity(
                            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                                putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                            },
                        )
                    }
                }
            },
            fullWidth(root, 8),
        )

        connectButton = actionButton("Connect driver", primary = true) { toggleDriver() }
        root.addView(connectButton, fullWidth(root, 32))
        root.addView(
            actionButton("Open NEXUS") { openNexus() },
            fullWidth(root, 12),
        )
        root.addView(
            actionButton("Revoke / Unpair") { revokeAndUnpair() },
            fullWidth(root, 12),
        )
        root.addView(
            textView(12f, MUTED).apply {
                text = "Only the encrypted device token is stored on this phone. " +
                    "Banking, authenticator and password apps are never read or " +
                    "controlled. Volume Down stops the driver instantly."
                setLineSpacing(0f, 1.25f)
            },
            fullWidth(root, 28),
        )

        return ScrollView(this).apply {
            setBackgroundColor(BACKGROUND)
            addView(root)
        }
    }

    companion object {
        private const val REQUEST_NOTIFICATIONS = 42
        private val BACKGROUND = Color.rgb(11, 15, 20)
        private val MUTED = Color.rgb(148, 163, 184)
        private val CYAN = Color.rgb(34, 211, 238)
        private val EMERALD = Color.rgb(52, 211, 153)
    }
}
