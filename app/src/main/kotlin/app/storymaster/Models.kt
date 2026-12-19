package app.storymaster

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable data class JoinResp(val token: String, @SerialName("student_id") val studentId: String, @SerialName("class") val className: String)
@Serializable data class TokenResp(val token: String)
@Serializable data class PersonRef(val id: String, val name: String)

@Serializable
data class Me(
    val student: PersonRef,
    @SerialName("class") val cls: PersonRef,
    val points: Int,
    @SerialName("class_points") val classPoints: Int,
    val tier: Int,
    @SerialName("tier_name") val tierName: String,
    @SerialName("next_tier_at") val nextTierAt: Int? = null,
    @SerialName("allowance_minutes") val allowanceMinutes: Int,
    @SerialName("used_seconds") val usedSeconds: Int,
    @SerialName("remaining_seconds") val remainingSeconds: Int,
)

@Serializable data class LibraryEpisode(val id: String, val n: Int, val title: String, @SerialName("novel_id") val novelId: String, val novel: String, val topic: String, val level: String)
@Serializable data class Library(val episodes: List<LibraryEpisode>)

@Serializable data class Paragraph(val en: String, val zh: String)
@Serializable data class VocabItem(val word: String, val pinyin: String = "", val zh: String = "", val meaning: String = "")
@Serializable data class QuizItem(val q: String, val options: List<String>, val answer: Int? = null)
@Serializable data class Panel(val caption: String = "", val narration: String, @SerialName("zh_caption") val zhCaption: String = "", @SerialName("image_prompt") val imagePrompt: String = "")
@Serializable data class Predict(val question: String = "What do you think happens next?")
@Serializable data class Motivation(val character: String = "", val question: String)
@Serializable data class Ending(val title: String = "", val text: String)
@Serializable data class Literature(
    val predict: Predict = Predict(),
    val motivations: List<Motivation> = emptyList(),
    val endings: List<Ending> = emptyList(),
    @SerialName("writing_prompt") val writingPrompt: String = "",
)
@Serializable data class Story(
    val title: String, val summary: String = "", val paragraphs: List<Paragraph>,
    val vocabulary: List<VocabItem> = emptyList(), val quiz: List<QuizItem> = emptyList(),
    val panels: List<Panel> = emptyList(), val literature: Literature = Literature(),
)
@Serializable data class Mine(val kind: String, val key: String = "", val text: String = "")
@Serializable data class Tally(val choice: String, val c: Int)
@Serializable data class Post(val id: String, val key: String = "", val text: String, val name: String, val hidden: Boolean = false)
@Serializable data class Activity(val mine: List<Mine> = emptyList(), val tally: List<Tally> = emptyList(), val posts: List<Post> = emptyList())
@Serializable data class ResponseResp(val gained: Int, val status: Me)
@Serializable data class Asset(val id: String, val tier: Int, val kind: String, val ord: Int, val mime: String)
@Serializable data class EpisodeResp(val id: String, val n: Int, val title: String, val status: String, @SerialName("unlocked_tier") val unlockedTier: Int, val story: Story, val assets: List<Asset>)

@Serializable data class ProgressResp(val gained: Int, val score: Int? = null, val total: Int? = null, val status: Me)

@Serializable
data class Budget(
    val state: String,
    @SerialName("monthly_cap_rm") val monthlyCapRm: Double,
    @SerialName("spent_rm") val spentRm: Double,
    @SerialName("reserved_rm") val reservedRm: Double,
    @SerialName("available_rm") val availableRm: Double,
    @SerialName("today_rm") val todayRm: Double,
    @SerialName("consumed_pct") val consumedPct: Double,
)
@Serializable data class ClassRow(val id: String, val code: String, val name: String, @SerialName("tier_lock") val tierLock: Int, val points: Int, val tier: Int, @SerialName("tier_name") val tierName: String)
@Serializable data class ClassList(val classes: List<ClassRow>)
@Serializable data class StudentRow(val id: String, val name: String, val points: Int)
@Serializable data class Roster(val students: List<StudentRow>, val points: Int)
@Serializable data class NovelRow(val id: String, val title: String, val topic: String, val level: String)
@Serializable data class EpisodeRow(val id: String, @SerialName("novel_id") val novelId: String, val n: Int, val title: String, val status: String)
@Serializable data class NovelList(val novels: List<NovelRow>, val episodes: List<EpisodeRow>)
@Serializable data class ApiError(val error: String = "Something went wrong", val code: String? = null)
