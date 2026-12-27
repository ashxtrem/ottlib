package dev.ottlib.core.model

import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class AskEventTest {
    private val envelope = """"v":1,"runId":"a480de93-801a-4e16-be94-222de8cb004c","seq":1"""

    @Test fun everyOutcomeIsExplicit() {
        AskOutcome.entries.forEach { expected ->
            val event = Json.decodeFromString<AskEvent>(terminal(expected.name.lowercase())) as AskEvent.Finished
            assertEquals(expected, event.outcome)
        }
        assertThrows(SerializationException::class.java) { Json.decodeFromString<AskEvent>(terminal("unknown")) }
    }

    @Test fun discriminatorIsLocalToTheEnvelopeAndStrictReadersRejectUnknownData() {
        val notice = """{$envelope,"kind":"notice","code":"MODEL_FALLBACK","effectiveModel":"Default"}"""
        val event = Json.decodeFromString<AskEvent>(notice) as AskEvent.Notice
        assertEquals("Default", event.effectiveModel)
        assertEquals(null, event.requestedModel)
        assertThrows(SerializationException::class.java) {
            Json.decodeFromString<AskEvent>(notice.replace("}", ""","debug":true}"""))
        }
    }

    private fun terminal(value: String) =
        """{$envelope,"kind":"finished","outcome":"$value","libraryCount":1,"discoverCount":0,"retryable":false}"""
}
