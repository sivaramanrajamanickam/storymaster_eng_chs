package app.storymaster

import android.content.Context

/** Remembers the gateway address and the sign-in so students don't type them every day. */
class Store(context: Context) {
    private val p = context.getSharedPreferences("storymaster", Context.MODE_PRIVATE)
    var baseUrl: String
        get() = p.getString("url", null) ?: BuildConfig.GATEWAY_URL
        set(v) { p.edit().putString("url", v.trim().trimEnd('/')).apply() }
    var token: String
        get() = p.getString("token", "") ?: ""
        set(v) { p.edit().putString("token", v).apply() }
    var role: String
        get() = p.getString("role", "") ?: ""
        set(v) { p.edit().putString("role", v).apply() }
    var name: String
        get() = p.getString("name", "") ?: ""
        set(v) { p.edit().putString("name", v).apply() }
    var code: String
        get() = p.getString("code", "") ?: ""
        set(v) { p.edit().putString("code", v).apply() }
    var showChinese: Boolean
        get() = p.getBoolean("zh", true)
        set(v) { p.edit().putBoolean("zh", v).apply() }
    fun signOut() { p.edit().remove("token").remove("role").apply() }
}
