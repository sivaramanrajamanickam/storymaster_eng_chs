package app.storymaster

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch

sealed class Screen {
    data object Login : Screen()
    data object Home : Screen()
    data object Episode : Screen()
    data object Teacher : Screen()
    data object Lesson : Screen()
    data object Settings : Screen()
}

class AppViewModel(application: Application) : AndroidViewModel(application) {
    val store = Store(application)
    val api = Api(store)

    var screen by mutableStateOf<Screen>(if (store.token.isNotEmpty()) (if (store.role == "teacher") Screen.Teacher else Screen.Home) else Screen.Login)
    var busy by mutableStateOf(false)
    var message by mutableStateOf<String?>(null)
    val isTeacher: Boolean get() = store.role == "teacher"

    var me by mutableStateOf<Me?>(null)
    var library by mutableStateOf<List<LibraryEpisode>>(emptyList())
    var episode by mutableStateOf<EpisodeResp?>(null)
    var activity by mutableStateOf(Activity())
    var showChinese by mutableStateOf(store.showChinese)
    var lastQuiz by mutableStateOf<ProgressResp?>(null)

    // teacher
    var budget by mutableStateOf<Budget?>(null)
    var classes by mutableStateOf<List<ClassRow>>(emptyList())
    var roster by mutableStateOf<Roster?>(null)
    var rosterClass by mutableStateOf<ClassRow?>(null)
    var novels by mutableStateOf<NovelList?>(null)
    var emergency by mutableStateOf(false)

    /** Runs [block] with a spinner; shows friendly errors; signs out when the session expired. */
    fun run(showBusy: Boolean = true, block: suspend () -> Unit) {
        viewModelScope.launch {
            if (showBusy) busy = true
            try { block() } catch (e: ApiException) {
                if (e.status == 401 && screen != Screen.Login) { signOut("Please sign in again.") } else message = e.message
            } catch (e: Exception) {
                message = "Something went wrong. Please try again."
            } finally { if (showBusy) busy = false }
        }
    }

    fun setGateway(url: String) { store.baseUrl = url }

    fun studentLogin(url: String, code: String, name: String) = run {
        store.baseUrl = url; store.token = ""
        val r = api.join(code.trim(), name.trim())
        store.token = r.token; store.role = "student"; store.name = name.trim(); store.code = code.trim()
        screen = Screen.Home
        loadHome()
    }

    fun teacherLogin(url: String, password: String) = run {
        store.baseUrl = url; store.token = ""
        store.token = api.teacherLogin(password).token; store.role = "teacher"
        screen = Screen.Teacher
        loadTeacher()
    }

    fun signOut(note: String? = null) {
        store.signOut(); me = null; episode = null; budget = null
        screen = Screen.Login; message = note
    }

    fun loadHome() = run(showBusy = me == null) {
        me = api.get<Me>("/v1/me")
        library = api.get<Library>("/v1/library").episodes
    }

    fun openEpisode(id: String) = run {
        episode = api.get<EpisodeResp>("/v1/episodes/$id")
        activity = runCatching { api.get<Activity>("/v1/episodes/$id/activity") }.getOrDefault(Activity())
        lastQuiz = null
        screen = Screen.Episode
    }

    fun closeEpisode() {
        screen = if (isTeacher) Screen.Teacher else Screen.Home
        episode = null
        if (!isTeacher) loadHome()
    }

    fun toggleChinese() { showChinese = !showChinese; store.showChinese = showChinese }

    /** Called every 15 s while a student is reading/watching; returns updated remaining time. */
    fun heartbeat(seconds: Int) {
        if (isTeacher || seconds <= 0) return
        run(showBusy = false) { me = api.post<Me>("/v1/view", obj("seconds" to seconds)) }
    }

    fun markRead() = run(showBusy = false) {
        val ep = episode ?: return@run
        val r = api.post<ProgressResp>("/v1/progress", obj("episode_id" to ep.id, "kind" to "read"))
        me = r.status
        message = if (r.gained > 0) "+${r.gained} points for finishing the chapter!" else "Already counted. Great job!"
    }

    fun submitQuiz(answers: List<Int>) = run {
        val ep = episode ?: return@run
        val r = api.post<ProgressResp>("/v1/progress", obj("episode_id" to ep.id, "kind" to "quiz", "answers" to answers))
        me = r.status; lastQuiz = r
    }

    /** Literature Mode: kind = predict | discuss | vote | write. */
    fun respond(kind: String, key: Int? = null, choice: Int? = null, text: String = "") = run {
        val ep = episode ?: return@run
        val r = api.post<ResponseResp>("/v1/responses", obj("episode_id" to ep.id, "kind" to kind, "key" to key, "choice" to choice, "text" to text))
        me = r.status
        activity = api.get<Activity>("/v1/episodes/${ep.id}/activity")
        message = if (r.gained > 0) "+${r.gained} points!" else "Saved"
    }

    // ---- teacher ----
    fun loadTeacher() = run(showBusy = budget == null) {
        budget = api.get<Budget>("/v1/admin/budget")
        emergency = budget?.state == "EMERGENCY_STOP"
        classes = api.get<ClassList>("/v1/classes").classes
        novels = api.get<NovelList>("/v1/novels")
    }

    fun setEmergency(on: Boolean) = run {
        api.send("POST", "/v1/admin/emergency", obj("on" to on))
        loadTeacher()
    }

    fun createClass(name: String, form: Int) = run {
        val r = api.raw("POST", "/v1/classes", obj("name" to name, "form" to form))
        message = "Class created. Join code: " + Regex("\"code\":\"(\\w+)\"").find(r)?.groupValues?.get(1)
        loadTeacher()
    }

    fun openRoster(c: ClassRow) = run {
        rosterClass = c
        roster = api.get<Roster>("/v1/classes/${c.id}")
    }

    fun award(studentId: String, points: Int) = run(showBusy = false) {
        api.send("POST", "/v1/points", obj("student_id" to studentId, "points" to points))
        rosterClass?.let { roster = api.get<Roster>("/v1/classes/${it.id}") }
        classes = api.get<ClassList>("/v1/classes").classes
    }

    fun setClassForm(c: ClassRow, form: Int) = run(showBusy = false) {
        api.send("PUT", "/v1/classes/${c.id}", obj("form" to form))
        classes = api.get<ClassList>("/v1/classes").classes
    }

    fun setTierLock(c: ClassRow, tier: Int) = run(showBusy = false) {
        api.send("PUT", "/v1/classes/${c.id}", obj("tier_lock" to tier))
        classes = api.get<ClassList>("/v1/classes").classes
    }

    fun approve(id: String, approved: Boolean) = run(showBusy = false) {
        api.send("POST", "/v1/episodes/$id/approve", obj("approved" to approved))
        novels = api.get<NovelList>("/v1/novels")
    }

    // ---- teacher: create a lesson (topic, form, durations, references) and generate it ----
    var lessonProgress by mutableStateOf<String?>(null)
    var lessonEpisodeId by mutableStateOf<String?>(null)
    var lessonNovelId by mutableStateOf<String?>(null)
    var lessonRefs by mutableStateOf<List<RefRow>>(emptyList())
    private val lessonDone = mutableSetOf<String>()
    var lessonFinished by mutableStateOf(false)

    fun resetLesson() { lessonProgress = null; lessonEpisodeId = null; lessonNovelId = null; lessonRefs = emptyList(); lessonDone.clear(); lessonFinished = false }

    fun removeReference(novelId: String, refId: String) = run(showBusy = false) {
        api.send("POST", "/v1/references/$refId/delete")
        lessonRefs = api.get<RefList>("/v1/novels/$novelId/references").references
    }

    fun loadRefs(novelId: String) = run(showBusy = false) { lessonRefs = api.get<RefList>("/v1/novels/$novelId/references").references }

    /** Creates the novel (if new) and the episode, then generates story, comic pictures and voices. Safe to press again after an error. */
    fun generateLesson(
        existingNovelId: String?, title: String, topic: String, form: Int, classMinutes: Int, materialMinutes: Int,
        withComic: Boolean, withVoice: Boolean, refs: List<Pair<String, String>> = emptyList(),
    ) {
        viewModelScope.launch {
            busy = true; lessonFinished = false
            try {
                var novelId = lessonNovelId ?: existingNovelId
                if (novelId == null) {
                    lessonProgress = "Creating novel…"
                    novelId = api.post<IdResp>("/v1/novels", obj("title" to title, "topic" to topic, "form" to form,
                        "class_minutes" to classMinutes, "material_minutes" to materialMinutes)).id
                    lessonNovelId = novelId
                } else if (lessonNovelId == null) {
                    lessonNovelId = novelId
                    api.send("PUT", "/v1/novels/$novelId", obj("topic" to topic, "form" to form, "class_minutes" to classMinutes, "material_minutes" to materialMinutes))
                }
                val nid = novelId!!
                if ("refs" !in lessonDone) {
                    refs.forEachIndexed { i, r ->
                        lessonProgress = "Adding reference ${i + 1} of ${refs.size}…"
                        api.send("POST", "/v1/novels/$nid/references", obj("title" to r.first, "text" to r.second))
                    }
                    lessonDone.add("refs")
                }
                var epId = lessonEpisodeId
                if (epId == null) {
                    lessonProgress = "Creating episode…"
                    epId = api.post<IdResp>("/v1/novels/$nid/episodes").id
                    lessonEpisodeId = epId
                }
                var panels = 0
                if ("story" !in lessonDone) {
                    lessonProgress = "Writing the story with English and Mandarin guide… (about a minute)"
                    panels = api.post<StoryGen>("/v1/episodes/$epId/story").story.panels.size
                    lessonDone.add("story"); lessonDone.add("panels:$panels")
                } else {
                    panels = lessonDone.firstOrNull { it.startsWith("panels:") }?.substringAfter(":")?.toIntOrNull() ?: 0
                }
                if (withComic) for (i in 0 until panels) {
                    if ("comic:$i" in lessonDone) continue
                    lessonProgress = "Drawing comic picture ${i + 1} of $panels…"
                    api.send("POST", "/v1/episodes/$epId/comic/$i"); lessonDone.add("comic:$i")
                }
                if (withVoice) for (i in 0 until panels) {
                    if ("voice:$i" in lessonDone) continue
                    lessonProgress = "Recording voice ${i + 1} of $panels…"
                    api.send("POST", "/v1/episodes/$epId/voice/$i"); lessonDone.add("voice:$i")
                }
                lessonProgress = "Done! Preview it, then publish to students."
                lessonFinished = true
                loadTeacher()
            } catch (e: ApiException) {
                message = e.message
                lessonProgress = "Stopped: ${e.message}. Press the button again to continue where it stopped."
            } catch (e: Exception) {
                message = "Something went wrong. Press the button again to continue."
            } finally { busy = false }
        }
    }

    fun publishLesson() {
        val id = lessonEpisodeId ?: return
        run { api.send("POST", "/v1/episodes/$id/approve", obj("approved" to true)); message = "Published to students"; resetLesson(); screen = Screen.Teacher; loadTeacher() }
    }

    // ---- teacher: keys, Drive, spending rules ----
    var keys by mutableStateOf<List<KeyRow>>(emptyList())
    var spend by mutableStateOf<SpendSettings?>(null)
    var device by mutableStateOf<DeviceStart?>(null)
    var driveConnected by mutableStateOf(false)

    fun loadSettings() = run(showBusy = keys.isEmpty()) {
        keys = api.get<KeysResp>("/v1/admin/keys").keys
        spend = api.get<SpendSettings>("/v1/admin/settings")
    }

    fun saveKey(name: String, value: String) = run {
        keys = api.json.decodeFromString<KeysResp>(api.raw("PUT", "/v1/admin/keys", obj("name" to name, "value" to value))).keys
        message = "Saved"
    }

    fun clearKey(name: String) = run {
        keys = api.json.decodeFromString<KeysResp>(api.raw("POST", "/v1/admin/keys/clear", obj("name" to name))).keys
    }

    fun connectDrive() = run {
        val d = api.post<DeviceStart>("/v1/admin/drive/start")
        device = d; driveConnected = false
        // Poll in the background until the teacher approves on google.com/device (up to ~10 minutes).
        viewModelScope.launch {
            var tries = 0
            while (device?.deviceCode == d.deviceCode && tries < 120 && !driveConnected) {
                kotlinx.coroutines.delay(maxOf(d.interval, 3) * 1000L); tries++
                try {
                    if (api.post<PollResp>("/v1/admin/drive/poll", obj("device_code" to d.deviceCode)).status == "connected") {
                        driveConnected = true; device = null; message = "Google Drive connected ✓"
                        keys = api.get<KeysResp>("/v1/admin/keys").keys
                    }
                } catch (e: ApiException) { message = e.message; device = null }
            }
        }
    }

    fun saveSpend(monthly: Double, daily: Double, perRequest: Double, video: Boolean) = run {
        spend = api.json.decodeFromString<SpendSettings>(api.raw("PUT", "/v1/admin/settings", obj(
            "monthly_cap_rm" to monthly, "daily_cap_rm" to daily, "per_request_cap_rm" to perRequest, "video_enabled" to video)))
        message = "Spending rules saved"
        loadTeacher()
    }
}
