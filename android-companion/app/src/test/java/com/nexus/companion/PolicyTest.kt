package com.nexus.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PolicyTest {

    @Test
    fun `defaults block authenticators and banking`() {
        val policy = DevicePolicy()
        assertTrue(policy.isBlocked("com.google.android.apps.authenticator2"))
        assertTrue(policy.isBlocked("com.onepassword.android"))
        assertTrue(policy.isBlocked("com.phonepe.app"))
        assertFalse(policy.isBlocked("com.example.notes"))
        assertFalse(policy.isBlocked(null))
        assertFalse(policy.isBlocked(""))
    }

    @Test
    fun `own package and settings are never blocked`() {
        val policy = DevicePolicy(
            blockedPackages = setOf("com.nexus.companion", "com.android.settings"),
        )
        assertFalse(policy.isBlocked("com.nexus.companion"))
        assertFalse(policy.isBlocked("com.android.settings"))
        assertTrue(policy.isOwnPackage("com.nexus.companion"))
    }

    @Test
    fun `config parse reads nested config and caps values`() {
        val root = Json.parseObject(
            """
            {"ok":true,"config":{
              "protocolVersion":1,
              "blockedPackages":["com.example.bank"],
              "approvalMode":"full_auto",
              "maxTreeNodes":500,
              "stepTimeoutMs":9000
            }}
            """.trimIndent(),
        )
        val policy = DevicePolicy.fromConfigJson(root)
        assertEquals("full_auto", policy.approvalMode)
        assertEquals(80, policy.maxTreeNodes)
        assertEquals(9_000L, policy.stepTimeoutMs)
        assertTrue(policy.isBlocked("com.example.bank"))
        // Compiled-in floor survives a server list.
        assertTrue(policy.isBlocked("com.google.android.apps.authenticator2"))
    }

    @Test
    fun `config parse defaults approval mode to guarded`() {
        val policy = DevicePolicy.fromConfigJson(
            Json.parseObject("""{"config":{"approvalMode":"ask"}}"""),
        )
        assertEquals("guarded", policy.approvalMode)
        assertEquals(80, policy.maxTreeNodes)
        assertEquals(8_000L, policy.stepTimeoutMs)
    }
}
