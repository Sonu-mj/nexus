package com.nexus.companion

/**
 * Device policy, fetched from GET /api/android/config on connect and kept
 * in RAM only (thin shell: nothing but the device token is persisted).
 * The compiled-in defaults below apply until the first fetch succeeds and
 * whenever the server sends nothing usable.
 */
data class DevicePolicy(
    val blockedPackages: Set<String> = DEFAULT_BLOCKED_PACKAGES,
    val approvalMode: String = "guarded",
    val maxTreeNodes: Int = DEFAULT_MAX_TREE_NODES,
    val stepTimeoutMs: Long = DEFAULT_STEP_TIMEOUT_MS,
) {
    /**
     * True when the agent must not read or control [packageName].
     * Our own package and system Settings are never blocked, even if the
     * server lists them: the user must always be able to reach the
     * companion and the accessibility settings to stop the driver.
     */
    fun isBlocked(packageName: String?): Boolean {
        if (packageName.isNullOrBlank()) return false
        if (packageName in NEVER_BLOCKED_PACKAGES) return false
        return packageName in blockedPackages
    }

    fun isOwnPackage(packageName: String?): Boolean = packageName == OWN_PACKAGE

    companion object {
        const val OWN_PACKAGE = "com.nexus.companion"
        const val DEFAULT_MAX_TREE_NODES = 80
        const val DEFAULT_STEP_TIMEOUT_MS = 8_000L

        val NEVER_BLOCKED_PACKAGES: Set<String> = setOf(
            OWN_PACKAGE,
            "com.android.settings",
        )

        /**
         * Compiled-in floor: authenticators, password managers and common
         * banking/finance apps. The server list replaces this only when it
         * is non-empty, and the union is used so a server list can never
         * silently unblock these.
         */
        val DEFAULT_BLOCKED_PACKAGES: Set<String> = setOf(
            // Authenticators
            "com.google.android.apps.authenticator2",
            "com.authy.authy",
            "com.microsoft.azureauthenticator",
            "org.fedorahosted.freeotp",
            "com.duosecurity.duomobile",
            // Password managers
            "com.onepassword.android",
            "com.x8bit.bitwarden",
            "com.lastpass.lpandroid",
            "com.dashlane",
            "keepass2android.keepass2android",
            "org.keepassxc.keepassxc",
            "me.proton.pass",
            // Banking / payments (India-first, owner locale)
            "com.sbi.lotusintouch",
            "com.csam.icici.bank.imobile",
            "com.hdfcbank.payzapp",
            "com.axis.mobile",
            "com.msf.kbank.mobile",
            "net.one97.paytm",
            "com.phonepe.app",
            "com.google.android.apps.nbu.paisa.user",
            "in.org.npci.upiapp",
            "com.freecharge.android",
            "com.mobikwik_new",
            // Global banking / wallets
            "com.chase.sig.android",
            "com.wf.wellsfargomobile",
            "com.bankofamerica.digitalwallet",
            "com.paypal.android.p2pmobile",
            "com.venmo",
            "com.squareup.cash",
            "com.coinbase.android",
            "com.binance.dev",
        )

        /** Parse a config response; accepts top-level or nested config/policy. */
        fun fromConfigJson(root: Map<String, Any?>): DevicePolicy {
            val node = root.objectOrNull("config")
                ?: root.objectOrNull("policy")
                ?: root
            val serverBlocked = node.stringList("blockedPackages").toSet()
            val blocked = if (serverBlocked.isEmpty()) {
                DEFAULT_BLOCKED_PACKAGES
            } else {
                DEFAULT_BLOCKED_PACKAGES + serverBlocked
            }
            val maxNodes = (node.intOrNull("maxTreeNodes") ?: DEFAULT_MAX_TREE_NODES)
                .coerceIn(10, 80)
            val stepTimeout = (node.longOrNull("stepTimeoutMs") ?: DEFAULT_STEP_TIMEOUT_MS)
                .coerceIn(1_000L, 60_000L)
            return DevicePolicy(
                blockedPackages = blocked,
                approvalMode = node.stringOrNull("approvalMode")?.takeIf { it == "guarded" || it == "full_auto" } ?: "guarded",
                maxTreeNodes = maxNodes,
                stepTimeoutMs = stepTimeout,
            )
        }
    }
}
