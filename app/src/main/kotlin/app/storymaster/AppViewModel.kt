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

    fun createClass(name: String) = run {
        val r = api.raw("POST", "/v1/classes", obj("name" to name))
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

    fun setTierLock(c: ClassRow, tier: Int) = run(showBusy = false) {
        api.send("PUT", "/v1/classes/${c.id}", obj("tier_lock" to tier))
        classes = api.get<ClassList>("/v1/classes").classes
    }

    fun approve(id: String, approved: Boolean) = run(showBusy = false) {
        api.send("POST", "/v1/episodes/$id/approve", obj("approved" to approved))
        novels = api.get<NovelList>("/v1/novels")
    }
}
