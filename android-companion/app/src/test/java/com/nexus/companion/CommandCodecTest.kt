package com.nexus.companion

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class CommandCodecTest {

    @Test
    fun `parses a command frame`() {
        val command = CommandCodec.parseCommand(
            """{"type":"command","id":"c1","action":"click_ref","payload":{"ref":"a3"}}""",
        )!!
        assertEquals("c1", command.id)
        assertEquals("click_ref", command.action)
        assertEquals("a3", command.payload["ref"])
    }

    @Test
    fun `non command frames return null`() {
        assertNull(CommandCodec.parseCommand("""{"type":"ping"}"""))
        assertNull(CommandCodec.parseCommand("""{"type":"pong"}"""))
    }

    @Test
    fun `unknown action and missing id are rejected with codes`() {
        try {
            CommandCodec.parseCommand(
                """{"type":"command","id":"c1","action":"rm_rf","payload":{}}""",
            )
            fail("expected CommandException")
        } catch (e: CommandException) {
            assertEquals("UNKNOWN_ACTION", e.code)
        }
        try {
            CommandCodec.parseCommand("""{"type":"command","action":"scroll"}""")
            fail("expected CommandException")
        } catch (e: CommandException) {
            assertEquals("BAD_COMMAND", e.code)
        }
    }

    @Test
    fun `ok and error results serialize to protocol shape`() {
        val ok = JSONObject(
            CommandCodec.okResult("c9", mapOf("tree" to mapOf("packageName" to "com.x"))),
        )
        assertEquals("command-result", ok.getString("type"))
        assertEquals("c9", ok.getString("id"))
        assertTrue(ok.getBoolean("ok"))
        assertEquals("com.x", ok.getJSONObject("result").getJSONObject("tree").getString("packageName"))

        val error = JSONObject(
            CommandCodec.errorResult("c9", "HUMAN_TAKEOVER_REQUIRED", "blocked app"),
        )
        assertFalse(error.getBoolean("ok"))
        assertEquals("HUMAN_TAKEOVER_REQUIRED", error.getString("code"))
        assertEquals("blocked app", error.getString("error"))
    }

    @Test
    fun `json round trips nested values and escapes`() {
        val original = linkedMapOf<String, Any?>(
            "text" to "quote \" newline \n tab \t unicode ₹",
            "count" to 42,
            "ratio" to 1.5,
            "flag" to true,
            "nothing" to null,
            "list" to listOf(1, "two", false),
            "nested" to mapOf("bounds" to listOf(0, 10, 100, 200)),
        )
        val parsed = Json.parseObject(Json.stringify(original))
        assertEquals(original["text"], parsed["text"])
        assertEquals(42.0, parsed["count"])
        assertEquals(1.5, parsed["ratio"])
        assertEquals(true, parsed["flag"])
        assertNull(parsed["nothing"])
        assertEquals(listOf(1.0, "two", false), parsed["list"])
    }
}
