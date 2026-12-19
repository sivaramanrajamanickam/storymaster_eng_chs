package app.storymaster

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

private data class TabSpec(val label: String, val tier: Int)
private val TABS = listOf(TabSpec("📖 Read", 1), TabSpec("🎨 Comic", 2), TabSpec("🎧 Listen", 3), TabSpec("🎬 Watch", 4), TabSpec("💬 Discuss", 1))

@Composable
fun EpisodeScreen(vm: AppViewModel) {
    val ep = vm.episode ?: return
    val teacher = vm.isTeacher
    var tab by remember { mutableIntStateOf(0) }
    val me = vm.me
    // Local countdown so the clock moves every second; the gateway is told every 15 s and is the source of truth.
    var remaining by remember { mutableIntStateOf(if (teacher) Int.MAX_VALUE else me?.remainingSeconds ?: 0) }
    LaunchedEffect(me?.remainingSeconds) { if (!teacher && me != null) remaining = me.remainingSeconds }
    val audio = remember { AudioPlayer() }
    DisposableEffect(Unit) { onDispose { audio.stop() } }
    LaunchedEffect(teacher) {
        if (teacher) return@LaunchedEffect
        val meter = ViewMeter(15)
        var last = System.nanoTime()
        while (isActive) {
            delay(1000)
            val now = System.nanoTime()
            val d = (now - last) / 1_000_000; last = now
            if (remaining > 0) remaining -= 1
            val send = meter.tick(d)
            if (send > 0) vm.heartbeat(send)
        }
    }
    val timeUp = !teacher && remaining <= 0
    if (timeUp) LaunchedEffect(Unit) { audio.stop() }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            Header("Episode ${ep.n}: ${ep.title}", if (teacher) "Teacher preview" else "⏱ ${formatTime(remaining)} left today", onBack = { audio.stop(); vm.closeEpisode() }) {
                Pill(if (vm.showChinese) "中文 ✓" else "中文", selected = vm.showChinese) { vm.toggleChinese() }
            }
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TABS.forEachIndexed { i, t ->
                    val locked = t.tier > ep.unlockedTier
                    Pill((if (locked) "🔒 " else "") + t.label, selected = tab == i, enabled = !locked) { audio.stop(); tab = i }
                }
            }
            val t = TABS[tab]
            if (t.tier > ep.unlockedTier) LockedCard(vm, ep, t) else when (tab) {
                0 -> ReadTab(vm, ep)
                1 -> PanelsTab(vm, ep, audio, withVoice = false)
                2 -> PanelsTab(vm, ep, audio, withVoice = true)
                3 -> WatchTab(vm, ep, audio)
                else -> DiscussTab(vm, ep)
            }
        }
        if (timeUp) {
            Box(Modifier.fillMaxSize().background(Color(0xEE1D2433)), contentAlignment = Alignment.Center) {
                Column(Modifier.padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("⏰ Time is up for today", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                    Text("Great reading! Come back tomorrow. Good behaviour earns more time.", color = Color(0xFFD9DBFF), fontSize = 15.sp)
                    BigButton("Back to my stories") { vm.closeEpisode() }
                }
            }
        }
    }
}

@Composable
private fun LockedCard(vm: AppViewModel, ep: EpisodeResp, t: TabSpec) {
    val me = vm.me
    Column(Modifier.padding(16.dp)) {
        SoftCard {
            Text("🔒 ${t.label.substring(2)} is locked", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            val next = me?.nextTierAt
            val text = if (t.tier == ep.unlockedTier + 1 && next != null && me != null)
                "Your class needs ${next - me.classPoints} more points. Read, answer quizzes and join the discussion to earn them together!"
            else "Keep earning points as a class to unlock this."
            Text(text, color = Muted, fontSize = 14.sp, modifier = Modifier.padding(top = 6.dp))
        }
    }
}

@Composable
private fun ReadTab(vm: AppViewModel, ep: EpisodeResp) {
    val story = ep.story
    val answers = remember(ep.id) { mutableStateListOf<Int>().also { l -> repeat(story.quiz.size) { l.add(-1) } } }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Text(story.title, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold) }
        item {
            SoftCard {
                story.paragraphs.forEachIndexed { i, p ->
                    Text(p.en, fontSize = 17.sp, lineHeight = 26.sp, modifier = Modifier.padding(top = if (i == 0) 0.dp else 12.dp))
                    if (vm.showChinese) Text(p.zh, fontSize = 15.sp, lineHeight = 23.sp, color = Mint, modifier = Modifier.padding(top = 4.dp))
                }
            }
        }
        if (story.vocabulary.isNotEmpty()) {
            item { SectionTitle("📝 Words to know") }
            items(story.vocabulary.size) { i ->
                val v = story.vocabulary[i]
                SoftCard {
                    Text(v.word, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    if (v.meaning.isNotBlank()) Text(v.meaning, fontSize = 14.sp)
                    if (vm.showChinese && (v.zh.isNotBlank() || v.pinyin.isNotBlank())) Text("${v.zh}  ${v.pinyin}".trim(), color = Mint, fontSize = 14.sp)
                }
            }
        }
        if (!vm.isTeacher) item { BigButton("I finished reading ✓") { vm.markRead() } }
        if (story.quiz.isNotEmpty()) {
            item { SectionTitle("❓ Quick quiz", "Answer all questions, then check.") }
            items(story.quiz.size) { qi ->
                val q = story.quiz[qi]
                SoftCard {
                    Text("${qi + 1}. ${q.q}", fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                    q.options.forEachIndexed { oi, o ->
                        val picked = answers.getOrElse(qi) { -1 } == oi
                        Row(
                            Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(12.dp))
                                .background(if (picked) IndigoSoft else Paper).clickable { if (qi < answers.size) answers[qi] = oi }.padding(12.dp),
                        ) { Text((if (picked) "● " else "○ ") + o, fontSize = 15.sp) }
                    }
                }
            }
            item {
                val r = vm.lastQuiz
                if (r != null) SoftCard { Text("You got ${r.score} of ${r.total}! ${if (r.gained > 0) "+${r.gained} points" else ""}", fontWeight = FontWeight.Bold, color = Good, fontSize = 18.sp) }
                else BigButton("Check my answers", enabled = !vm.isTeacher && answers.none { it < 0 }) { vm.submitQuiz(answers.toList()) }
            }
        }
    }
}

@Composable
private fun PanelPicture(vm: AppViewModel, assetId: String?, modifier: Modifier = Modifier) {
    val bmp by rememberAssetImage(vm.api, assetId)
    Box(modifier.clip(RoundedCornerShape(14.dp)).background(IndigoSoft), contentAlignment = Alignment.Center) {
        val b = bmp
        if (b != null) Image(b.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else Text(if (assetId == null) "Picture coming soon" else "Loading…", color = Muted, fontSize = 13.sp)
    }
}

@Composable
private fun PanelsTab(vm: AppViewModel, ep: EpisodeResp, audio: AudioPlayer, withVoice: Boolean) {
    val scope = rememberCoroutineScope()
    var playing by remember { mutableIntStateOf(-1) }
    fun img(i: Int) = ep.assets.firstOrNull { it.kind == "image" && it.ord == i }?.id
    fun aud(i: Int) = ep.assets.firstOrNull { it.kind == "audio" && it.ord == i }?.id
    val panels = ep.story.panels
    if (panels.none { img(panels.indexOf(it)) != null }) {
        Column(Modifier.padding(16.dp)) { SoftCard { Text("Your teacher is still drawing this comic. Check back soon! 🎨", color = Muted) } }
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (withVoice) item {
            BigButton(if (playing >= 0) "⏹ Stop" else "▶ Play the whole story") {
                if (playing >= 0) { audio.stop(); playing = -1 } else scope.launch {
                    for (i in panels.indices) {
                        val a = aud(i) ?: continue
                        playing = i
                        audio.play(vm.api.mediaUrl(a))
                        if (playing != i) return@launch
                    }
                    playing = -1
                }
            }
        }
        items(panels.size) { i ->
            val p = panels[i]
            SoftCard {
                PanelPicture(vm, img(i), Modifier.fillMaxWidth().aspectRatio(4f / 3f))
                Text(p.caption.ifBlank { p.narration }, fontSize = 16.sp, modifier = Modifier.padding(top = 10.dp))
                if (vm.showChinese && p.zhCaption.isNotBlank()) Text(p.zhCaption, color = Mint, fontSize = 14.sp, modifier = Modifier.padding(top = 2.dp))
                if (withVoice) {
                    val a = aud(i)
                    Row(Modifier.padding(top = 8.dp)) {
                        Pill(if (playing == i) "⏹ Stop" else if (a == null) "No voice yet" else "🔊 Listen", selected = playing == i, enabled = a != null) {
                            if (a == null) return@Pill
                            if (playing == i) { audio.stop(); playing = -1 } else scope.launch {
                                playing = i
                                audio.play(vm.api.mediaUrl(a))
                                if (playing == i) playing = -1
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Tier 4: the "animation" is made on the phone from the comic pictures and voices (slow pan and zoom with subtitles), so it costs nothing. */
@Composable
private fun WatchTab(vm: AppViewModel, ep: EpisodeResp, audio: AudioPlayer) {
    val panels = ep.story.panels
    val ctx = LocalContext.current
    var playing by remember { mutableStateOf(false) }
    var cur by remember { mutableIntStateOf(0) }
    var progress by remember { mutableStateOf(0f) }
    fun img(i: Int) = ep.assets.firstOrNull { it.kind == "image" && it.ord == i }?.id
    fun aud(i: Int) = ep.assets.firstOrNull { it.kind == "audio" && it.ord == i }?.id
    val videos = ep.assets.filter { it.kind == "video" }.sortedBy { it.ord }

    LaunchedEffect(playing) {
        if (!playing) { audio.stop(); return@LaunchedEffect }
        var i = cur
        while (i < panels.size) {
            cur = i; progress = 0f
            var lenMs = 0L
            val a = aud(i)
            val job = async { if (a != null) audio.play(vm.api.mediaUrl(a)) { lenMs = it } else 0L }
            val start = System.nanoTime()
            while (isActive) {
                androidx.compose.runtime.withFrameNanos { }
                val el = (System.nanoTime() - start) / 1_000_000
                val dur = buildTimeline(listOf(if (lenMs > 0) lenMs else null))[0].durationMs
                progress = (el.toFloat() / dur).coerceAtMost(1f)
                if (el >= dur && job.isCompleted) break
                if (el >= dur + 10_000) break
            }
            job.cancel()
            i++
        }
        playing = false; cur = 0; progress = 0f
    }

    if (panels.none { img(panels.indexOf(it)) != null }) {
        Column(Modifier.padding(16.dp)) { SoftCard { Text("The animation will appear once the comic is ready. 🎬", color = Muted) } }
        return
    }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val move = kenBurns(cur, progress)
        val bmp by rememberAssetImage(vm.api, img(cur))
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 10f).clip(RoundedCornerShape(16.dp)).background(Color.Black)) {
            val b = bmp
            if (b != null) Image(
                b.asImageBitmap(), null,
                Modifier.fillMaxSize().graphicsLayer { scaleX = move.scale; scaleY = move.scale; translationX = move.dx * size.width; translationY = move.dy * size.height },
                contentScale = ContentScale.Crop,
            )
            val p = panels.getOrNull(cur)
            if (p != null) Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color(0xAA000000)).padding(10.dp)) {
                Text(p.narration, color = Color.White, fontSize = 15.sp)
                if (vm.showChinese && p.zhCaption.isNotBlank()) Text(p.zhCaption, color = Color(0xFF99F6E4), fontSize = 13.sp)
            }
        }
        LinearProgressIndicator(progress = { ((cur + progress) / panels.size.coerceAtLeast(1)).coerceIn(0f, 1f) }, color = Amber, trackColor = IndigoSoft, modifier = Modifier.fillMaxWidth().height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Pill(if (playing) "⏸ Pause" else "▶ Play", selected = true) { playing = !playing }
            Pill("⏮ Restart") { playing = false; cur = 0; progress = 0f; audio.stop() }
        }
        if (videos.isNotEmpty()) {
            SectionTitle("🎥 AI video clips")
            videos.forEach { v ->
                Pill("▶ Open clip ${v.ord + 1}") { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(vm.api.mediaUrl(v.id))).setDataAndType(Uri.parse(vm.api.mediaUrl(v.id)), "video/mp4")) } }
            }
        }
    }
}

/** StoryVerse Literature Mode: predict, discuss motivations, vote on endings, write a short response. */
@Composable
private fun DiscussTab(vm: AppViewModel, ep: EpisodeResp) {
    val lit = ep.story.literature
    val act = vm.activity
    val teacher = vm.isTeacher
    fun mine(kind: String, key: String = "") = act.mine.firstOrNull { it.kind == kind && it.key == key }?.text
    LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { Text("StoryVerse · Literature Mode", fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = IndigoDark) }
        if (teacher) item { SoftCard { Text("Teacher preview. Students answer here and earn points for the whole class.", color = Muted, fontSize = 13.sp) } }

        item {
            SoftCard {
                Text("🔮 Predict what happens next  (+2)", fontWeight = FontWeight.Bold)
                Text(lit.predict.question, fontSize = 15.sp, modifier = Modifier.padding(vertical = 6.dp))
                AnswerBox(initial = mine("predict"), enabled = !teacher, label = "My prediction", minLen = 3, button = if (mine("predict") == null) "Save prediction" else "Update") {
                    vm.respond("predict", text = it)
                }
            }
        }
        lit.motivations.forEachIndexed { qi, q ->
            item(key = "mot$qi") {
                SoftCard {
                    Text("🧠 Why did ${q.character.ifBlank { "they" }} do that?  (+3)", fontWeight = FontWeight.Bold)
                    Text(q.question, fontSize = 15.sp, modifier = Modifier.padding(vertical = 6.dp))
                    AnswerBox(initial = mine("discuss", qi.toString()), enabled = !teacher, label = "My idea", minLen = 3, button = if (mine("discuss", qi.toString()) == null) "Share my idea" else "Update") {
                        vm.respond("discuss", key = qi, text = it)
                    }
                    val posts = act.posts.filter { it.key == qi.toString() }
                    if (posts.isNotEmpty()) {
                        Text("Classmates say:", color = Muted, fontSize = 13.sp, modifier = Modifier.padding(top = 10.dp))
                        posts.take(6).forEach { p -> Text("${p.name}: ${p.text}", fontSize = 14.sp, modifier = Modifier.padding(top = 4.dp)) }
                    } else if (mine("discuss", qi.toString()) == null && !teacher) {
                        Text("Share your idea to see what classmates think.", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(top = 8.dp))
                    }
                }
            }
        }
        if (lit.endings.isNotEmpty()) item {
            SoftCard {
                Text("🗳 Vote for the next ending  (+1)", fontWeight = FontWeight.Bold)
                Text("The most popular ending shapes the next episode!", color = Muted, fontSize = 13.sp, modifier = Modifier.padding(bottom = 6.dp))
                val myVote = mine("vote", "vote")?.toIntOrNull()
                val total = act.tally.sumOf { it.c }.coerceAtLeast(1)
                lit.endings.forEachIndexed { i, e ->
                    val votes = act.tally.firstOrNull { it.choice == i.toString() }?.c ?: 0
                    Column(
                        Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(12.dp)).background(if (myVote == i) IndigoSoft else Paper)
                            .clickable(enabled = !teacher) { vm.respond("vote", choice = i) }.padding(12.dp),
                    ) {
                        Text((if (myVote == i) "✅ " else "") + e.title, fontWeight = FontWeight.SemiBold)
                        Text(e.text, fontSize = 14.sp)
                        if (myVote != null || teacher) {
                            LinearProgressIndicator(progress = { votes.toFloat() / total }, color = Amber, trackColor = Color.White, modifier = Modifier.fillMaxWidth().padding(top = 6.dp).height(8.dp))
                            Text("$votes vote${if (votes == 1) "" else "s"}", fontSize = 12.sp, color = Muted)
                        }
                    }
                }
            }
        }
        item {
            SoftCard {
                Text("✍️ Write a short response  (+5)", fontWeight = FontWeight.Bold)
                Text(lit.writingPrompt.ifBlank { "Write 3 sentences about this chapter." }, fontSize = 15.sp, modifier = Modifier.padding(vertical = 6.dp))
                AnswerBox(initial = mine("write"), enabled = !teacher, label = "My writing", minLen = 20, lines = 5, button = if (mine("write") == null) "Submit writing" else "Update") {
                    vm.respond("write", text = it)
                }
            }
        }
    }
}

@Composable
private fun AnswerBox(initial: String?, enabled: Boolean, label: String, minLen: Int, button: String, lines: Int = 3, onSend: (String) -> Unit) {
    var text by remember(initial) { mutableStateOf(initial ?: "") }
    OutlinedTextField(text, { text = it.take(1500) }, label = { Text(label) }, minLines = lines, enabled = enabled, modifier = Modifier.fillMaxWidth())
    Box(Modifier.padding(top = 8.dp)) {
        BigButton(button, enabled = enabled && text.trim().length >= minLen && text.trim() != initial) { onSend(text.trim()) }
    }
}
