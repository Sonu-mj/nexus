package com.nexus.companion

/**
 * Minimal pure-Kotlin JSON reader/writer.
 *
 * The companion is a frozen thin shell with a tiny, fixed protocol, so it
 * carries no serialization library. Values map to Kotlin types:
 * object -> Map<String, Any?>, array -> List<Any?>, string -> String,
 * number -> Double, boolean -> Boolean, null -> null.
 * Pure JVM: unit-testable without Android.
 */
object Json {

    fun parse(text: String): Any? {
        val parser = Parser(text)
        val value = parser.readValue()
        parser.skipWhitespace()
        if (!parser.atEnd()) throw IllegalArgumentException("Trailing characters in JSON")
        return value
    }

    fun parseObject(text: String): Map<String, Any?> {
        val value = parse(text)
        @Suppress("UNCHECKED_CAST")
        return value as? Map<String, Any?>
            ?: throw IllegalArgumentException("JSON value is not an object")
    }

    fun stringify(value: Any?): String {
        val out = StringBuilder()
        write(value, out)
        return out.toString()
    }

    private fun write(value: Any?, out: StringBuilder) {
        when (value) {
            null -> out.append("null")
            is Boolean -> out.append(if (value) "true" else "false")
            is String -> writeString(value, out)
            is Int, is Long, is Short, is Byte -> out.append(value.toString())
            is Double -> {
                require(value.isFinite()) { "Non-finite number is not valid JSON" }
                if (value == value.toLong().toDouble() && kotlin.math.abs(value) < 1e15) {
                    out.append(value.toLong().toString())
                } else {
                    out.append(value.toString())
                }
            }
            is Float -> write(value.toDouble(), out)
            is Map<*, *> -> {
                out.append('{')
                var first = true
                for ((key, entryValue) in value) {
                    if (!first) out.append(',')
                    first = false
                    writeString(key.toString(), out)
                    out.append(':')
                    write(entryValue, out)
                }
                out.append('}')
            }
            is Iterable<*> -> {
                out.append('[')
                var first = true
                for (item in value) {
                    if (!first) out.append(',')
                    first = false
                    write(item, out)
                }
                out.append(']')
            }
            is Array<*> -> write(value.asList(), out)
            else -> writeString(value.toString(), out)
        }
    }

    private fun writeString(text: String, out: StringBuilder) {
        out.append('"')
        for (ch in text) {
            when (ch) {
                '"' -> out.append("\\\"")
                '\\' -> out.append("\\\\")
                '\n' -> out.append("\\n")
                '\r' -> out.append("\\r")
                '\t' -> out.append("\\t")
                '\b' -> out.append("\\b")
                '\u000C' -> out.append("\\f")
                else -> {
                    if (ch < ' ') {
                        out.append("\\u")
                        out.append(ch.code.toString(16).padStart(4, '0'))
                    } else {
                        out.append(ch)
                    }
                }
            }
        }
        out.append('"')
    }

    private class Parser(private val text: String) {
        private var index = 0

        fun atEnd(): Boolean = index >= text.length

        fun skipWhitespace() {
            while (index < text.length && text[index] in " \t\n\r") index++
        }

        fun readValue(): Any? {
            skipWhitespace()
            if (atEnd()) throw IllegalArgumentException("Unexpected end of JSON")
            return when (text[index]) {
                '{' -> readObject()
                '[' -> readArray()
                '"' -> readString()
                't' -> readLiteral("true", true)
                'f' -> readLiteral("false", false)
                'n' -> readLiteral("null", null)
                else -> readNumber()
            }
        }

        private fun readLiteral(literal: String, value: Any?): Any? {
            if (!text.startsWith(literal, index)) {
                throw IllegalArgumentException("Invalid JSON literal at $index")
            }
            index += literal.length
            return value
        }

        private fun readObject(): Map<String, Any?> {
            expect('{')
            val map = LinkedHashMap<String, Any?>()
            skipWhitespace()
            if (consume('}')) return map
            while (true) {
                skipWhitespace()
                val key = readString()
                skipWhitespace()
                expect(':')
                map[key] = readValue()
                skipWhitespace()
                if (consume('}')) return map
                expect(',')
            }
        }

        private fun readArray(): List<Any?> {
            expect('[')
            val list = mutableListOf<Any?>()
            skipWhitespace()
            if (consume(']')) return list
            while (true) {
                list.add(readValue())
                skipWhitespace()
                if (consume(']')) return list
                expect(',')
            }
        }

        private fun readString(): String {
            expect('"')
            val out = StringBuilder()
            while (true) {
                if (atEnd()) throw IllegalArgumentException("Unterminated JSON string")
                val ch = text[index++]
                when (ch) {
                    '"' -> return out.toString()
                    '\\' -> {
                        if (atEnd()) throw IllegalArgumentException("Unterminated JSON escape")
                        when (val esc = text[index++]) {
                            '"' -> out.append('"')
                            '\\' -> out.append('\\')
                            '/' -> out.append('/')
                            'b' -> out.append('\b')
                            'f' -> out.append('\u000C')
                            'n' -> out.append('\n')
                            'r' -> out.append('\r')
                            't' -> out.append('\t')
                            'u' -> {
                                if (index + 4 > text.length) {
                                    throw IllegalArgumentException("Bad unicode escape")
                                }
                                val hex = text.substring(index, index + 4)
                                index += 4
                                out.append(hex.toInt(16).toChar())
                            }
                            else -> throw IllegalArgumentException("Bad JSON escape: $esc")
                        }
                    }
                    else -> out.append(ch)
                }
            }
        }

        private fun readNumber(): Double {
            val start = index
            if (index < text.length && text[index] == '-') index++
            while (index < text.length && text[index] in "0123456789.eE+-") index++
            if (start == index) throw IllegalArgumentException("Invalid JSON value at $index")
            return text.substring(start, index).toDouble()
        }

        private fun expect(ch: Char) {
            skipWhitespace()
            if (atEnd() || text[index] != ch) {
                throw IllegalArgumentException("Expected '$ch' at $index")
            }
            index++
        }

        private fun consume(ch: Char): Boolean {
            skipWhitespace()
            if (!atEnd() && text[index] == ch) {
                index++
                return true
            }
            return false
        }
    }
}

/** Typed accessors over parsed JSON objects. */
fun Map<String, Any?>.stringOrNull(key: String): String? = this[key] as? String

fun Map<String, Any?>.intOrNull(key: String): Int? = (this[key] as? Number)?.toInt()

fun Map<String, Any?>.longOrNull(key: String): Long? = (this[key] as? Number)?.toLong()

fun Map<String, Any?>.boolOrNull(key: String): Boolean? = this[key] as? Boolean

@Suppress("UNCHECKED_CAST")
fun Map<String, Any?>.objectOrNull(key: String): Map<String, Any?>? =
    this[key] as? Map<String, Any?>

fun Map<String, Any?>.stringList(key: String): List<String> =
    (this[key] as? List<*>)?.filterIsInstance<String>() ?: emptyList()
