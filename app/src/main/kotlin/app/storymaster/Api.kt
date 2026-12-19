package app.storymaster

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(message: String, val code: String? = null, val status: Int = 0) : Exception(message)

class Api(private val store: Store) {
    val json = Json { ignoreUnknownKeys = true }
    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    private fun build(path: String): Request.Builder {
        val base = store.baseUrl
        if (base.isBlank()) throw ApiException("Enter the gateway address first")
        val b = try { Request.Builder().url(base.trimEnd('/') + path) } catch (e: IllegalArgumentException) {
            throw ApiException("That gateway address does not look right")
        }
        if (store.token.isNotEmpty()) b.header("Authorization", "Bearer " + store.token)
        return b
    }

    suspend fun raw(method: String, path: String, body: JsonObject? = null): String = withContext(Dispatchers.IO) {
        val rb = when (method) {
            "GET" -> null
            else -> (body?.toString() ?: "{}").toRequestBody("application/json".toMediaType())
        }
        val req = build(path).method(method, rb).build()
        try {
            client.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val e = runCatching { json.decodeFromString<ApiError>(text) }.getOrNull()
                    throw ApiException(e?.error ?: "Server error ${resp.code}", e?.code, resp.code)
                }
                text
            }
        } catch (e: IOException) {
            throw ApiException("No connection to the StoryMaster server. Check your internet.")
        }
    }

    suspend inline fun <reified T> get(path: String): T = json.decodeFromString(raw("GET", path))
    suspend inline fun <reified T> post(path: String, body: JsonObject = JsonObject(emptyMap())): T = json.decodeFromString(raw("POST", path, body))
    suspend fun send(method: String, path: String, body: JsonObject = JsonObject(emptyMap())) { raw(method, path, body) }

    suspend fun join(code: String, name: String): JoinResp {
        val body = buildJsonObject { put("code", JsonPrimitive(code)); put("name", JsonPrimitive(name)) }
        return json.decodeFromString(raw("POST", "/v1/join", body))
    }
    suspend fun teacherLogin(password: String): TokenResp {
        val body = buildJsonObject { put("password", JsonPrimitive(password)) }
        return json.decodeFromString(raw("POST", "/v1/teacher/login", body))
    }

    fun mediaUrl(assetId: String): String = store.baseUrl.trimEnd('/') + "/v1/media/" + assetId + "?t=" + store.token

    suspend fun mediaBytes(assetId: String): ByteArray = withContext(Dispatchers.IO) {
        val req = build("/v1/media/$assetId").build()
        try {
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    val e = runCatching { json.decodeFromString<ApiError>(resp.body?.string().orEmpty()) }.getOrNull()
                    throw ApiException(e?.error ?: "Could not load picture", e?.code, resp.code)
                }
                resp.body?.bytes() ?: ByteArray(0)
            }
        } catch (e: IOException) {
            throw ApiException("No connection")
        }
    }
}

fun obj(vararg pairs: Pair<String, Any?>): JsonObject = buildJsonObject {
    for ((k, v) in pairs) when (v) {
        null -> put(k, kotlinx.serialization.json.JsonNull)
        is Boolean -> put(k, JsonPrimitive(v))
        is Number -> put(k, JsonPrimitive(v))
        is String -> put(k, JsonPrimitive(v))
        is List<*> -> put(k, kotlinx.serialization.json.JsonArray(v.map { x -> if (x is Number) JsonPrimitive(x) else JsonPrimitive(x.toString()) }))
        else -> put(k, JsonPrimitive(v.toString()))
    }
}
