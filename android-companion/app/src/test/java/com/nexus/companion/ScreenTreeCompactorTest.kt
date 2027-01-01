package com.nexus.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ScreenTreeCompactorTest {

    private fun node(
        index: Int,
        text: String? = null,
        className: String? = "android.widget.TextView",
        clickable: Boolean = false,
        editable: Boolean = false,
        scrollable: Boolean = false,
        password: Boolean = false,
        bounds: List<Int> = listOf(0, 0, 100, 50),
    ) = RawNode(
        sourceIndex = index,
        className = className,
        text = text,
        contentDescription = null,
        bounds = bounds,
        clickable = clickable,
        editable = editable,
        scrollable = scrollable,
        password = password,
        packageName = "com.example.app",
    )

    @Test
    fun `drops empty containers and assigns sequential refs`() {
        val compacted = ScreenTreeCompactor.compact(
            listOf(
                node(0), // empty container: dropped
                node(1, text = "Hello"),
                node(2, text = "Tap", clickable = true, className = "android.widget.Button"),
            ),
            maxNodes = 80,
        )
        assertEquals(2, compacted.size)
        assertEquals("a1", compacted[0].ref)
        assertEquals(1, compacted[0].sourceIndex)
        assertEquals("a2", compacted[1].ref)
        assertEquals("button", compacted[1].role)
    }

    @Test
    fun `password text is redacted but field remains`() {
        val compacted = ScreenTreeCompactor.compact(
            listOf(
                node(
                    0,
                    text = "hunter2",
                    editable = true,
                    password = true,
                    className = "android.widget.EditText",
                ),
            ),
            maxNodes = 80,
        )
        assertEquals(1, compacted.size)
        assertEquals("[REDACTED_PASSWORD]", compacted[0].text)
        assertEquals("password", compacted[0].role)
    }

    @Test
    fun `empty password field has null text`() {
        val compacted = ScreenTreeCompactor.compact(
            listOf(node(0, editable = true, password = true)),
            maxNodes = 80,
        )
        assertEquals(1, compacted.size)
        assertNull(compacted[0].text)
    }

    @Test
    fun `caps at max nodes and trims long text`() {
        val raw = (0 until 200).map { node(it, text = "x".repeat(500)) }
        val compacted = ScreenTreeCompactor.compact(raw, maxNodes = 80)
        assertEquals(80, compacted.size)
        assertEquals(200, compacted[0].text!!.length)
        assertEquals("a80", compacted.last().ref)
    }

    @Test
    fun `zero size non editable nodes are dropped`() {
        val compacted = ScreenTreeCompactor.compact(
            listOf(node(0, text = "ghost", bounds = listOf(0, 0, 0, 0))),
            maxNodes = 80,
        )
        assertEquals(0, compacted.size)
    }
}
