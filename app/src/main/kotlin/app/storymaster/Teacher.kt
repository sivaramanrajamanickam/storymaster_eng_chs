package app.storymaster

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val CLASS_LENGTHS = listOf(30, 40, 60, 80)
private val MATERIAL_LENGTHS = listOf(10, 15, 20, 30)

/** Rough per-episode cost shown before generating (Gemini list prices, about RM4.5 per US$). Real costs are in the Budget tab. */
fun roughCostRm(materialMinutes: Int, comic: Boolean, voice: Boolean): Double {
    val panels = if (materialMinutes <= 10) 4 else if (materialMinutes <= 20) 6 else 8
    return 0.10 + (if (comic) panels * 0.18 else 0.0) + (if (voice) panels * 0.05 else 0.0)
}

@Composable
fun LessonScreen(vm: AppViewModel) {
    val ctx = LocalContext.current
    var novelId by remember { mutableStateOf<String?>(null) }   // null = new novel
    var title by remember { mutableStateOf("") }
    var topic by remember { mutableStateOf("") }
    var form by remember { mutableIntStateOf(1) }
    var classMin by remember { mutableIntStateOf(40) }
    var matMin by remember { mutableIntStateOf(15) }
    var comic by remember { mutableStateOf(true) }
    var voice by remember { mutableStateOf(true) }
    val pending = remember { mutableStateListOf<Pair<String, String>>() }
    var refTitle by remember { mutableStateOf("") }
    var refText by remember { mutableStateOf("") }
    val novels = vm.novels?.novels.orEmpty()
    val running = vm.busy

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) {
            val text = runCatching {
                ctx.contentResolver.openInputStream(uri)?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty()
            }.getOrDefault("")
            val name = uri.lastPathSegment?.substringAfterLast('/')?.substringBeforeLast('.')?.ifBlank { null } ?: "Reference file"
            if (text.trim().length >= 50) pending.add(name to text.take(60000)) else vm.message = "Could not read text from that file. Use a .txt file or paste the text."
        }
    }

    LaunchedEffect(novelId) { novelId?.let { vm.loadRefs(it) } }
    LaunchedEffect(novelId, novels) {
        val n = novels.firstOrNull { it.id == novelId } ?: return@LaunchedEffect
        topic = n.topic; form = if (n.form in 1..5) n.form else 1; classMin = n.classMinutes; matMin = n.materialMinutes
    }

    Column(Modifier.fillMaxSize()) {
        Header("New lesson", "Topic, class and material", onBack = { vm.resetLesson(); vm.screen = Screen.Teacher })
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            SoftCard {
                Text("1. Which novel?", fontWeight = FontWeight.Bold)
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Pill("➕ New novel", selected = novelId == null) { novelId = null }
                    novels.forEach { n -> Pill(n.title, selected = novelId == n.id) { novelId = n.id } }
                }
                if (novelId == null) OutlinedTextField(title, { title = it.take(120) }, label = { Text("Novel title") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                else Text("A new episode will continue this story, using the class's voted ending.", color = Muted, fontSize = 13.sp, modifier = Modifier.padding(top = 8.dp))
            }
            SoftCard {
                Text("2. Topic", fontWeight = FontWeight.Bold)
                OutlinedTextField(topic, { topic = it.take(300) }, label = { Text("Curriculum topic, e.g. Caring for the environment") }, minLines = 2, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
            }
            SoftCard {
                Text("3. Class target", fontWeight = FontWeight.Bold)
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    (1..5).forEach { f -> Pill("Form $f", selected = form == f) { form = f } }
                }
                Text("Sets the English level (Form 1 is easiest, Form 5 is hardest).", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
            }
            SoftCard {
                Text("4. Length of your class", fontWeight = FontWeight.Bold)
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CLASS_LENGTHS.forEach { c -> Pill("$c min", selected = classMin == c) { classMin = c; if (matMin > c) matMin = MATERIAL_LENGTHS.last { it <= c }.coerceAtMost(c) } }
                }
                Text("5. Length of the material", fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 14.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    MATERIAL_LENGTHS.filter { it <= classMin }.forEach { m -> Pill("$m min", selected = matMin == m) { matMin = m } }
                }
                Text("How long reading, the quiz and the discussion should take. Longer material means a longer story and more pictures.", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
            }
            SoftCard {
                Text("6. Reference material (optional)", fontWeight = FontWeight.Bold)
                Text("Add a novel extract, poem or notes. The AI takes ideas from it and does not copy it. Only use text you may use in class.", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(vertical = 6.dp))
                vm.lessonRefs.forEach { r ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Text("📎 ${r.title} (${r.chars} chars)", Modifier.weight(1f), fontSize = 14.sp)
                        novelId?.let { id -> TextButton(onClick = { vm.removeReference(id, r.id) }) { Text("Remove") } }
                    }
                }
                pending.forEachIndexed { i, r ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Text("📎 ${r.first} (${r.second.length} chars)", Modifier.weight(1f), fontSize = 14.sp)
                        TextButton(onClick = { pending.removeAt(i) }) { Text("Remove") }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
                    Pill("📄 Open a text file") { picker.launch("text/*") }
                }
                OutlinedTextField(refTitle, { refTitle = it.take(80) }, label = { Text("Or paste text: title") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                OutlinedTextField(refText, { refText = it.take(60000) }, label = { Text("Pasted text") }, minLines = 3, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                Row(Modifier.padding(top = 8.dp)) {
                    Pill("Add pasted text") {
                        if (refText.trim().length >= 50) { pending.add((refTitle.ifBlank { "Pasted text" }) to refText.trim()); refTitle = ""; refText = "" }
                        else vm.message = "Paste at least a few sentences."
                    }
                }
            }
            SoftCard {
                Text("7. What to make", fontWeight = FontWeight.Bold)
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Pill("📖 Story (always)", selected = true) {}
                    Pill(if (comic) "🎨 Comic ✓" else "🎨 Comic", selected = comic) { comic = !comic; if (!comic) voice = false }
                    Pill(if (voice) "🎧 Voice ✓" else "🎧 Voice", selected = voice) { voice = !voice; if (voice) comic = true }
                }
                Text("Animation is made on the students' phones from the comic and voice, so it costs nothing extra.", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                Text("Estimated cost about RM%.2f (real cost shows in Budget).".format(roughCostRm(matMin, comic, voice)), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
            }
            vm.lessonProgress?.let { SoftCard { Text(it, fontSize = 15.sp) } }
            if (vm.lessonFinished) {
                BigButton("Preview") { vm.lessonEpisodeId?.let { vm.openEpisode(it) } }
                BigButton("Publish to students") { vm.publishLesson() }
            } else {
                val ready = topic.isNotBlank() && (novelId != null || title.isNotBlank()) && matMin <= classMin
                BigButton(if (vm.lessonEpisodeId == null) "Create and generate" else "Continue generating", enabled = ready && !running) {
                    vm.generateLesson(novelId, title.trim(), topic.trim(), form, classMin, matMin, comic, voice, pending.toList())
                }
            }
        }
    }
}

@Composable
fun SettingsScreen(vm: AppViewModel) {
    val ctx = LocalContext.current
    fun status(name: String) = vm.keys.firstOrNull { it.name == name }
    var gemini by remember { mutableStateOf("") }
    var clientId by remember { mutableStateOf("") }
    var clientSecret by remember { mutableStateOf("") }
    var folder by remember { mutableStateOf("") }
    var monthly by remember(vm.spend) { mutableStateOf(vm.spend?.monthlyCapRm?.toString() ?: "100") }
    var daily by remember(vm.spend) { mutableStateOf(vm.spend?.dailyCapRm?.toString() ?: "10") }
    var perReq by remember(vm.spend) { mutableStateOf(vm.spend?.perRequestCapRm?.toString() ?: "6") }
    var video by remember(vm.spend) { mutableStateOf(vm.spend?.videoEnabled ?: false) }

    Column(Modifier.fillMaxSize()) {
        Header("Settings", "Keys, Google Drive and spending", onBack = { vm.screen = Screen.Teacher; vm.loadTeacher() })
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            SoftCard {
                Text("🔑 Gemini API key", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                val g = status("GEMINI_API_KEY")
                Text(if (g?.configured == true) "Saved (${g.hint}) from ${if (g.source == "phone") "this phone" else "the server"}" else "Not set yet", color = if (g?.configured == true) Good else Bad, fontSize = 14.sp, modifier = Modifier.padding(vertical = 4.dp))
                OutlinedTextField(gemini, { gemini = it.trim() }, label = { Text("Paste a new key") }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), modifier = Modifier.fillMaxWidth())
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Pill("Save key") { if (gemini.length >= 10) { vm.saveKey("GEMINI_API_KEY", gemini); gemini = "" } else vm.message = "That key looks too short." }
                    Pill("Get a free key") { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://aistudio.google.com/apikey"))) } }
                }
                Text("The key is checked with Google before it is saved, then stored encrypted on your server. It is never shown to students.", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
            }
            SoftCard {
                Text("☁️ Google Drive (all content is saved here)", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                val connected = status("GOOGLE_REFRESH_TOKEN")?.configured == true
                Text(if (connected) "Connected ✓" else "Not connected", color = if (connected) Good else Bad, modifier = Modifier.padding(vertical = 4.dp))
                Text("One-time setup: in Google Cloud Console create an OAuth client of type \"TVs and Limited Input devices\", then paste its ID and secret here.", color = Muted, fontSize = 12.sp)
                OutlinedTextField(clientId, { clientId = it.trim() }, label = { Text("Client ID" + (status("GOOGLE_CLIENT_ID")?.takeIf { it.configured }?.let { " (saved ${it.hint})" } ?: "")) }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                OutlinedTextField(clientSecret, { clientSecret = it.trim() }, label = { Text("Client secret" + (status("GOOGLE_CLIENT_SECRET")?.takeIf { it.configured }?.let { " (saved ${it.hint})" } ?: "")) }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                OutlinedTextField(folder, { folder = it.trim() }, label = { Text("Drive folder ID (optional)" + (status("DRIVE_ROOT_FOLDER_ID")?.takeIf { it.configured }?.let { " (saved)" } ?: "")) }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Pill("Save") {
                        if (clientId.isNotBlank()) vm.saveKey("GOOGLE_CLIENT_ID", clientId)
                        if (clientSecret.isNotBlank()) vm.saveKey("GOOGLE_CLIENT_SECRET", clientSecret)
                        if (folder.isNotBlank()) vm.saveKey("DRIVE_ROOT_FOLDER_ID", folder)
                        clientId = ""; clientSecret = ""; folder = ""
                    }
                    Pill("Connect Google Drive", selected = true) { vm.connectDrive() }
                }
                vm.device?.let { d ->
                    SoftCard {
                        Text("On any device, open ${d.verificationUrl} and enter this code:", fontSize = 14.sp)
                        Text(d.userCode, fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, color = IndigoDark, modifier = Modifier.padding(vertical = 6.dp))
                        Pill("Open ${d.verificationUrl.removePrefix("https://")}") { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(d.verificationUrl))) } }
                        Text("Waiting for you to approve…", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                    }
                }
            }
            SoftCard {
                Text("💰 Spending rules", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                Text("The gateway refuses any AI request that would break these. New requests stop at 90% of the monthly budget.", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(vertical = 4.dp))
                NumberField(monthly, "Monthly budget (RM)") { monthly = it }
                NumberField(daily, "Daily limit (RM)") { daily = it }
                NumberField(perReq, "Largest single request (RM)") { perReq = it }
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Pill(if (video) "🎥 AI video (Veo): ON" else "🎥 AI video (Veo): OFF", selected = video) { video = !video }
                }
                Text("Video is expensive and always asks for an exact cost approval before each clip.", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp))
                Row(Modifier.padding(top = 10.dp)) {
                    BigButton("Save spending rules") {
                        val m = monthly.toDoubleOrNull(); val d = daily.toDoubleOrNull(); val r = perReq.toDoubleOrNull()
                        if (m == null || d == null || r == null || m <= 0 || d <= 0 || r <= 0) vm.message = "Enter numbers above zero." else vm.saveSpend(m, d, r, video)
                    }
                }
            }
        }
    }
}

@Composable
private fun NumberField(value: String, label: String, onChange: (String) -> Unit) {
    OutlinedTextField(value, onChange, label = { Text(label) }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
}
