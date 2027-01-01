package com.nexus.companion

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Foreground service (specialUse) hosting the driver while connected:
 *  - the WebSocket device client,
 *  - a non-touchable gradient border (cyan working, amber takeover/paused,
 *    emerald done),
 *  - a touchable bottom pill: Pause/Resume, Take Over/Hand Back, Stop,
 *  - tap ripples where the agent clicks.
 * Stopping clears the overlay and refuses further commands until the user
 * reconnects from the app; the socket stays up only to report state.
 */
class OverlayService : Service(), NexusBus.OverlayController {

    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var windowManager: WindowManager
    private var borderView: BorderView? = null
    private var pillView: LinearLayout? = null
    private var pillLabel: TextView? = null
    private var pauseButton: Button? = null
    private var takeoverButton: Button? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        NexusBus.overlayController = this
        startForegroundWithNotification()
        DeviceClient.connect(this)
        applyState(NexusBus.driverState, NexusBus.driverLabel)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // A fresh start from the app means the user wants the driver live;
        // clear a previous user stop so commands can run again.
        if (NexusBus.driverState == DriverState.STOPPED) {
            NexusBus.setLocalState(DriverState.IDLE, null, notifyServer = true)
        }
        DeviceClient.connect(this)
        return START_STICKY
    }

    override fun onDestroy() {
        DeviceClient.disconnect()
        removeOverlayViews()
        if (NexusBus.overlayController === this) NexusBus.overlayController = null
        super.onDestroy()
    }

    // ------------------------------------------------------------------
    // NexusBus.OverlayController (any thread -> main)
    // ------------------------------------------------------------------

    override fun setOverlayState(state: DriverState, label: String?) {
        mainHandler.post { applyState(state, label) }
    }

    override fun showTapRipple(x: Int, y: Int) {
        mainHandler.post { addRipple(x, y) }
    }

    override fun clearOverlay() {
        mainHandler.post { removeOverlayViews() }
    }

    // ------------------------------------------------------------------
    // Overlay windows
    // ------------------------------------------------------------------

    private fun canOverlay(): Boolean = Settings.canDrawOverlays(this)

    private fun applyState(state: DriverState, label: String?) {
        if (!canOverlay()) return
        when (state) {
            DriverState.IDLE, DriverState.STOPPED -> removeOverlayViews()
            DriverState.WORKING, DriverState.PAUSED,
            DriverState.TAKEOVER, DriverState.DONE -> {
                ensureBorder()
                ensurePill()
                borderView?.setState(state)
                updatePill(state, label)
                if (state == DriverState.DONE) {
                    mainHandler.postDelayed({
                        if (NexusBus.driverState == DriverState.DONE) {
                            NexusBus.setServerOverlayState(DriverState.IDLE, null)
                        }
                    }, DONE_LINGER_MS)
                }
            }
        }
    }

    private fun overlayParams(touchable: Boolean): WindowManager.LayoutParams {
        val flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            if (touchable) 0 else WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        return WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            flags,
            PixelFormat.TRANSLUCENT,
        )
    }

    private fun ensureBorder() {
        if (borderView != null) return
        val view = BorderView(this)
        runCatching { windowManager.addView(view, overlayParams(touchable = false)) }
            .onSuccess { borderView = view }
    }

    private fun ensurePill() {
        if (pillView != null) return
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()

        val label = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 13f
            maxLines = 1
        }
        pillLabel = label

        fun pillButton(text: String, onClick: () -> Unit): Button =
            Button(this).apply {
                this.text = text
                textSize = 13f
                setTextColor(Color.WHITE)
                background = GradientDrawable().apply {
                    cornerRadius = dp(16).toFloat()
                    setColor(Color.argb(70, 255, 255, 255))
                }
                setPadding(dp(14), dp(6), dp(14), dp(6))
                setOnClickListener { onClick() }
            }

        pauseButton = pillButton("Pause") {
            if (NexusBus.driverState == DriverState.PAUSED) {
                NexusBus.setLocalState(DriverState.WORKING, "Resumed")
            } else {
                NexusBus.setLocalState(DriverState.PAUSED, "Paused by you")
            }
        }
        takeoverButton = pillButton("Take Over") {
            if (NexusBus.driverState == DriverState.TAKEOVER) {
                NexusBus.setLocalState(DriverState.WORKING, "Handed back")
            } else {
                NexusBus.setLocalState(DriverState.TAKEOVER, "You are in control")
            }
        }
        val stopButton = pillButton("Stop") {
            NexusBus.setLocalState(DriverState.STOPPED, "Stopped by you")
            removeOverlayViews()
        }

        val pill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = GradientDrawable().apply {
                cornerRadius = dp(28).toFloat()
                setColor(Color.argb(225, 11, 15, 20))
                setStroke(dp(1), Color.argb(90, 255, 255, 255))
            }
            setPadding(dp(16), dp(8), dp(8), dp(8))
            addView(label)
            addView(pauseButton, spacedParams(dp(10)))
            addView(takeoverButton, spacedParams(dp(6)))
            addView(stopButton, spacedParams(dp(6)))
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = dp(28)
        }
        runCatching { windowManager.addView(pill, params) }
            .onSuccess { pillView = pill }
    }

    private fun spacedParams(leftMargin: Int): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { this.leftMargin = leftMargin }

    private fun updatePill(state: DriverState, label: String?) {
        pillLabel?.text = label ?: when (state) {
            DriverState.WORKING -> "NEXUS working"
            DriverState.PAUSED -> "Paused"
            DriverState.TAKEOVER -> "Your turn"
            DriverState.DONE -> "Done"
            else -> "NEXUS"
        }
        pauseButton?.text = if (state == DriverState.PAUSED) "Resume" else "Pause"
        takeoverButton?.text =
            if (state == DriverState.TAKEOVER) "Hand Back" else "Take Over"
    }

    private fun removeOverlayViews() {
        borderView?.let { runCatching { windowManager.removeView(it) } }
        pillView?.let { runCatching { windowManager.removeView(it) } }
        borderView = null
        pillView = null
        pillLabel = null
        pauseButton = null
        takeoverButton = null
    }

    private fun addRipple(x: Int, y: Int) {
        if (!canOverlay()) return
        val size = (56 * resources.displayMetrics.density).toInt()
        val ripple = RippleView(this)
        val params = WindowManager.LayoutParams(
            size,
            size,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            this.x = x - size / 2
            this.y = y - size / 2
        }
        runCatching { windowManager.addView(ripple, params) }.onSuccess {
            ripple.animate()
                .scaleX(1.8f)
                .scaleY(1.8f)
                .alpha(0f)
                .setDuration(450)
                .withEndAction { runCatching { windowManager.removeView(ripple) } }
                .start()
        }
    }

    // ------------------------------------------------------------------
    // Foreground notification
    // ------------------------------------------------------------------

    private fun startForegroundWithNotification() {
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        )
        manager.createNotificationChannel(channel)

        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification: Notification = Notification.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.notification_title))
            .setContentText(getString(R.string.notification_text))
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    /** Gradient border drawn around the screen edge. Never touchable. */
    private class BorderView(context: Context) : View(context) {
        private var colors = intArrayOf(CYAN, CYAN)
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 10f * resources.displayMetrics.density
        }

        fun setState(state: DriverState) {
            colors = when (state) {
                DriverState.WORKING -> intArrayOf(CYAN, BLUE)
                DriverState.PAUSED, DriverState.TAKEOVER -> intArrayOf(AMBER, ORANGE)
                DriverState.DONE -> intArrayOf(EMERALD, TEAL)
                else -> intArrayOf(CYAN, BLUE)
            }
            invalidate()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            if (width == 0 || height == 0) return
            paint.shader = LinearGradient(
                0f, 0f, width.toFloat(), height.toFloat(),
                colors, null, Shader.TileMode.CLAMP,
            )
            val inset = paint.strokeWidth / 2f
            canvas.drawRoundRect(
                RectF(inset, inset, width - inset, height - inset),
                36f, 36f, paint,
            )
        }

        companion object {
            private val CYAN = Color.rgb(34, 211, 238)
            private val BLUE = Color.rgb(59, 130, 246)
            private val AMBER = Color.rgb(245, 158, 11)
            private val ORANGE = Color.rgb(249, 115, 22)
            private val EMERALD = Color.rgb(16, 185, 129)
            private val TEAL = Color.rgb(20, 184, 166)
        }
    }

    private class RippleView(context: Context) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 3f * resources.displayMetrics.density
            color = Color.rgb(34, 211, 238)
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val radius = minOf(width, height) / 2f - paint.strokeWidth
            canvas.drawCircle(width / 2f, height / 2f, radius, paint)
        }
    }

    companion object {
        private const val CHANNEL_ID = "nexus_driver"
        private const val NOTIFICATION_ID = 1001
        private const val DONE_LINGER_MS = 2_500L

        fun start(context: Context) {
            val intent = Intent(context, OverlayService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, OverlayService::class.java))
        }
    }
}
