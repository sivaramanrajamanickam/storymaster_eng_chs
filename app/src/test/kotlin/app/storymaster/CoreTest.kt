package app.storymaster

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test fun timelineUsesAudioLengthWithMinimum() {
        val t = buildTimeline(listOf(2000L, 9000L, null))
        assertEquals(listOf(4000L, 9700L, 4000L), t.map { it.durationMs })
        assertEquals(listOf(0, 1, 2), t.map { it.panel })
    }

    @Test fun kenBurnsAlternatesAndStaysGentle() {
        assertEquals(1.0f, kenBurns(0, 0f).scale, 0.001f)
        assertEquals(1.15f, kenBurns(0, 1f).scale, 0.001f)
        assertEquals(1.15f, kenBurns(1, 0f).scale, 0.001f)
        assertEquals(1.0f, kenBurns(1, 1f).scale, 0.001f)
        for (p in 0..9) for (i in 0..5) {
            val m = kenBurns(i, p / 9f)
            assertTrue(m.scale in 1.0f..1.151f)
            assertTrue(Math.abs(m.dx) <= 0.031f)
        }
    }

    @Test fun viewMeterReportsInHeartbeats() {
        val m = ViewMeter(15)
        var sent = 0
        repeat(14) { sent += m.tick(1000) }
        assertEquals(0, sent)
        sent += m.tick(1000)
        assertEquals(15, sent)
        m.tick(2500)
        assertEquals(2, m.flush())
    }

    @Test fun formatsTime() {
        assertEquals("1:05", formatTime(65))
        assertEquals("0:00", formatTime(-3))
    }

    @Test fun parsesGatewayMe() {
        val me = json.decodeFromString<Me>("""{"student":{"id":"s","name":"Mei"},"class":{"id":"c","name":"1B"},"points":7,"class_points":120,"tier":2,"tier_name":"Comic","next_tier_at":300,"allowance_minutes":21,"used_seconds":30,"remaining_seconds":1230}""")
        assertEquals(2, me.tier)
        assertEquals(300, me.nextTierAt)
        assertEquals("1B", me.cls.name)
        val top = json.decodeFromString<Me>("""{"student":{"id":"s","name":"M"},"class":{"id":"c","name":"1B"},"points":0,"class_points":0,"tier":4,"tier_name":"Animation","next_tier_at":null,"allowance_minutes":20,"used_seconds":0,"remaining_seconds":1200}""")
        assertNull(top.nextTierAt)
    }

    @Test fun parsesEpisodeWithQuizWithoutAnswers() {
        val e = json.decodeFromString<EpisodeResp>("""{"id":"e","n":1,"title":"T","status":"approved","unlocked_tier":1,
          "story":{"title":"T","summary":"s","paragraphs":[{"en":"a","zh":"甲"}],"vocabulary":[{"word":"kite","pinyin":"fz","zh":"风筝","meaning":"toy"}],
          "quiz":[{"q":"Q?","options":["a","b"]}],"panels":[{"caption":"c","narration":"n","zh_caption":"z","image_prompt":"p"}]},"assets":[{"id":"a1","tier":2,"kind":"image","ord":0,"mime":"image/png"}]}""")
        assertNull(e.story.quiz[0].answer)
        assertEquals("image", e.assets[0].kind)
    }
}
