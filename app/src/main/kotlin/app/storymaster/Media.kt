package app.storymaster

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume

/** Small picture cache sized for low-RAM phones (about 1/16 of the app's memory). */
object ImageCache {
    private val cache = object : LruCache<String, Bitmap>((Runtime.getRuntime().maxMemory() / 16).toInt().coerceAtLeast(4 * 1024 * 1024)) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }
    fun get(id: String): Bitmap? = cache.get(id)
    fun put(id: String, b: Bitmap) { cache.put(id, b) }
}

/** Decode a picture no larger than [maxSide] pixels so big AI images don't run the phone out of memory. */
fun decodeScaled(bytes: ByteArray, maxSide: Int = 1280): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
    val opts = BitmapFactory.Options().apply { inSampleSize = sample; inPreferredConfig = Bitmap.Config.RGB_565 }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
}

/** null = loading, and a failed load stays null (the screen shows a placeholder). */
@Composable
fun rememberAssetImage(api: Api, assetId: String?): State<Bitmap?> = produceState<Bitmap?>(initialValue = assetId?.let { ImageCache.get(it) }, assetId) {
    if (assetId == null) { value = null; return@produceState }
    ImageCache.get(assetId)?.let { value = it; return@produceState }
    value = try {
        val bytes = api.mediaBytes(assetId)
        withContext(Dispatchers.Default) { decodeScaled(bytes) }?.also { ImageCache.put(assetId, it) }
    } catch (e: ApiException) { null }
}

/** One narration at a time. play() returns the length in ms once finished (or 0 if it could not play). */
class AudioPlayer {
    private var mp: MediaPlayer? = null

    fun stop() {
        mp?.let { runCatching { it.stop() }; runCatching { it.release() } }
        mp = null
    }

    suspend fun play(url: String, onLength: (Long) -> Unit = {}): Long = suspendCancellableCoroutine { cont ->
        stop()
        val p = MediaPlayer()
        mp = p
        var length = 0L
        p.setAudioAttributes(AudioAttributes.Builder().setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).setUsage(AudioAttributes.USAGE_MEDIA).build())
        p.setOnPreparedListener { length = it.duration.toLong(); onLength(length); it.start() }
        p.setOnCompletionListener { if (cont.isActive) cont.resume(length) }
        p.setOnErrorListener { _, _, _ -> if (cont.isActive) cont.resume(0L); true }
        try {
            p.setDataSource(url)
            p.prepareAsync()
        } catch (e: Exception) {
            if (cont.isActive) cont.resume(0L)
        }
        cont.invokeOnCancellation { if (mp === p) stop() else runCatching { p.release() } }
    }
}
