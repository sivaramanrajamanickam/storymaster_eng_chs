package app.storymaster

/** One comic panel in the animated reading: how long it stays on screen. */
data class Segment(val panel: Int, val durationMs: Long)

/**
 * Tier 4 "animation" is built on the phone from the comic panels and their voice, so it costs nothing.
 * Each panel lasts as long as its narration (plus a short pause), never shorter than [minMs].
 */
fun buildTimeline(audioMs: List<Long?>, minMs: Long = 4000, tailMs: Long = 700): List<Segment> =
    audioMs.mapIndexed { i, a -> Segment(i, maxOf(minMs, (a ?: 0L) + tailMs)) }

/** Gentle Ken Burns move for a panel: alternating zoom in / zoom out with a slow pan. progress is 0..1. */
data class Move(val scale: Float, val dx: Float, val dy: Float)

fun kenBurns(panel: Int, progress: Float): Move {
    val p = progress.coerceIn(0f, 1f)
    val zoomIn = panel % 2 == 0
    val scale = if (zoomIn) 1.0f + 0.15f * p else 1.15f - 0.15f * p
    val dir = if (panel % 4 < 2) 1f else -1f
    return Move(scale, dir * (p - 0.5f) * 0.06f, ((panel % 3) - 1) * (p - 0.5f) * 0.04f)
}

/** Time-based viewing meter: counts whole seconds to report to the gateway in 15 s heartbeats. */
class ViewMeter(private val heartbeatSec: Int = 15) {
    private var pendingMs = 0L
    /** Add elapsed time; returns seconds to send (0 if not yet due). */
    fun tick(deltaMs: Long): Int {
        pendingMs += deltaMs.coerceAtLeast(0)
        val due = (pendingMs / 1000).toInt()
        if (due < heartbeatSec) return 0
        pendingMs -= due * 1000L
        return due
    }
    fun flush(): Int { val s = (pendingMs / 1000).toInt(); pendingMs -= s * 1000L; return s }
}

fun formatTime(seconds: Int): String {
    val s = seconds.coerceAtLeast(0)
    return "%d:%02d".format(s / 60, s % 60)
}
