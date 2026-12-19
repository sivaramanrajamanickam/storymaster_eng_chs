package app.storymaster

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun LoginScreen(vm: AppViewModel) {
    var teacher by remember { mutableStateOf(vm.store.role == "teacher") }
    var url by remember { mutableStateOf(vm.store.baseUrl) }
    var code by remember { mutableStateOf(vm.store.code) }
    var name by remember { mutableStateOf(vm.store.name) }
    var password by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Box(Modifier.fillMaxWidth().background(Indigo).padding(top = 64.dp, bottom = 32.dp, start = 24.dp, end = 24.dp)) {
            Column {
                Text("📚 StoryMaster", color = Color.White, fontSize = 32.sp, fontWeight = FontWeight.ExtraBold)
                Text("Read, listen, watch and discuss stories that grow with your class.", color = Color(0xFFD9DBFF), fontSize = 15.sp, modifier = Modifier.padding(top = 6.dp))
            }
        }
        GapColumn(Modifier.padding(20.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Pill("🎒 Student", selected = !teacher) { teacher = false }
                Pill("🍎 Teacher", selected = teacher) { teacher = true }
            }
            if (!teacher) {
                OutlinedTextField(code, { code = it.uppercase().take(12) }, label = { Text("Class code") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(name, { name = it.take(40) }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            } else {
                OutlinedTextField(password, { password = it }, label = { Text("Teacher password") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), modifier = Modifier.fillMaxWidth())
            }
            OutlinedTextField(url, { url = it }, label = { Text("Server address") }, placeholder = { Text("https://storymaster-gateway.xxx.workers.dev") },
                singleLine = true, modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
            val ready = url.isNotBlank() && (if (teacher) password.isNotBlank() else code.isNotBlank() && name.isNotBlank())
            BigButton(if (teacher) "Sign in as teacher" else "Start reading", enabled = ready && !vm.busy) {
                if (teacher) vm.teacherLogin(url, password) else vm.studentLogin(url, code, name)
            }
            Text("Your teacher gives you the class code. Your daily reading time and the stories you can unlock depend on how the whole class behaves.",
                color = Muted, fontSize = 13.sp)
        }
    }
}

@Composable
fun HomeScreen(vm: AppViewModel) {
    val me = vm.me
    Column(Modifier.fillMaxSize()) {
        Header("Hi, ${me?.student?.name ?: vm.store.name} 👋", me?.let { "${it.cls.name} · ${it.points} points" }) {
            TextButton(onClick = { vm.signOut() }) { Text("Sign out", color = Color.White) }
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (me != null) item {
                SoftCard {
                    Text("Class unlock: Tier ${me.tier} · ${me.tierName}", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    val next = me.nextTierAt
                    if (next != null) {
                        val p = (me.classPoints.toFloat() / next).coerceIn(0f, 1f)
                        LinearProgressIndicator(progress = { p }, color = Amber, trackColor = IndigoSoft, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).height(10.dp))
                        Text("${me.classPoints} / $next class points. Read, answer quizzes and join discussions to unlock the next tier for everyone!", color = Muted, fontSize = 13.sp)
                    } else {
                        Text("Your class has unlocked everything. Amazing teamwork! 🎉", color = Good, fontSize = 14.sp, modifier = Modifier.padding(top = 4.dp))
                    }
                    Text("Tiers: 1 Story · 2 Comic · 3 Comic + Voice · 4 Animation", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                }
            }
            if (me != null) item {
                SoftCard {
                    Text("⏱ Time left today: ${formatTime(me.remainingSeconds)}", fontWeight = FontWeight.Bold, fontSize = 16.sp,
                        color = if (me.remainingSeconds <= 0) Bad else Ink)
                    Text("Good habits earn more daily reading time (${me.allowanceMinutes} minutes today).", color = Muted, fontSize = 13.sp)
                }
            }
            if (vm.library.isEmpty() && !vm.busy) item {
                SoftCard { Text("No stories yet. Your teacher will publish the first chapter soon.", color = Muted) }
            }
            val grouped = vm.library.groupBy { it.novel }
            grouped.forEach { (novel, eps) ->
                item(key = "n_$novel") { SectionTitle("📖 $novel", eps.first().topic) }
                items(eps, key = { it.id }) { e ->
                    SoftCard(onClick = { vm.openEpisode(e.id) }) {
                        Text("Episode ${e.n}", color = Indigo, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        Text(e.title, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                        Text(e.level, color = Muted, fontSize = 13.sp)
                    }
                }
            }
        }
    }
}

@Composable
fun TeacherScreen(vm: AppViewModel) {
    var tab by remember { mutableIntStateOf(0) }
    val ctx = LocalContext.current
    Column(Modifier.fillMaxSize()) {
        Header("Teacher", "AI Command Centre") {
            TextButton(onClick = { vm.loadSettings(); vm.screen = Screen.Settings }) { Text("⚙ Settings", color = Color.White) }
            TextButton(onClick = { vm.signOut() }) { Text("Sign out", color = Color.White) }
        }
        Row(Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("💰 Budget", "🏫 Classes", "📚 Episodes").forEachIndexed { i, t -> Pill(t, selected = tab == i) { tab = i } }
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            when (tab) {
                0 -> {
                    item {
                        SoftCard {
                            Text("✨ Create a lesson", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                            Text("Choose the topic, form, class length and material length. The story, comic and voices are made for you.", color = Muted, fontSize = 13.sp, modifier = Modifier.padding(vertical = 6.dp))
                            BigButton("New lesson") { vm.resetLesson(); vm.screen = Screen.Lesson }
                        }
                    }
                    val b = vm.budget
                    if (b != null) {
                        item {
                            SoftCard {
                                Text(b.state.replace('_', ' '), fontWeight = FontWeight.Bold, fontSize = 18.sp,
                                    color = if (b.state == "OPERATIONAL") Good else if (b.state == "ALERT" || b.state == "WARNING") Amber else Bad)
                                Text("Monthly budget RM%.2f".format(b.monthlyCapRm), color = Muted, fontSize = 14.sp)
                                LinearProgressIndicator(progress = { (b.consumedPct / 100.0).toFloat().coerceIn(0f, 1f) },
                                    color = if (b.consumedPct >= 75) Bad else Good, trackColor = IndigoSoft, modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp).height(12.dp))
                                Text("Spent RM%.2f · Reserved RM%.2f · Available RM%.2f".format(b.spentRm, b.reservedRm, b.availableRm), fontSize = 14.sp)
                                Text("Today RM%.2f · %.1f%% used".format(b.todayRm, b.consumedPct), color = Muted, fontSize = 13.sp)
                            }
                        }
                        item {
                            SoftCard {
                                Text("Emergency stop", fontWeight = FontWeight.Bold)
                                Text("Stops every AI request immediately. Students can still read what is already made.", color = Muted, fontSize = 13.sp, modifier = Modifier.padding(vertical = 6.dp))
                                BigButton(if (vm.emergency) "Resume AI requests" else "STOP all AI requests") { vm.setEmergency(!vm.emergency) }
                            }
                        }
                    }
                    item {
                        SoftCard {
                            Text("Make new stories, comics and voices", fontWeight = FontWeight.Bold)
                            Text("Generation, spending rules and prices are on the web dashboard.", color = Muted, fontSize = 13.sp, modifier = Modifier.padding(vertical = 6.dp))
                            BigButton("Open web dashboard") { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(vm.store.baseUrl))) } }
                        }
                    }
                }
                1 -> {
                    item { NewClassCard(vm) }
                    items(vm.classes, key = { it.id }) { c ->
                        SoftCard(onClick = { vm.openRoster(c) }) {
                            Text(c.name, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                            Text("Form ${if (c.form == 0) "any" else c.form.toString()} · Join code ${c.code} · ${c.points} points · Tier ${c.tier} ${c.tierName}", color = Muted, fontSize = 13.sp)
                            Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text("Form:", fontSize = 13.sp)
                                (1..5).forEach { f -> Pill("$f", selected = c.form == f) { vm.setClassForm(c, f) } }
                            }
                            Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text("Highest tier allowed:", fontSize = 13.sp)
                                (1..4).forEach { t -> Pill("$t", selected = c.tierLock == t) { vm.setTierLock(c, t) } }
                            }
                        }
                    }
                    val r = vm.roster
                    val rc = vm.rosterClass
                    if (r != null && rc != null) {
                        item { SectionTitle("Students in ${rc.name}") }
                        items(r.students, key = { it.id }) { s ->
                            SoftCard {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) { Text(s.name, fontWeight = FontWeight.SemiBold); Text("${s.points} points", color = Muted, fontSize = 13.sp) }
                                    Pill("+5") { vm.award(s.id, 5) }
                                    Box(Modifier.padding(4.dp))
                                    Pill("-5") { vm.award(s.id, -5) }
                                }
                            }
                        }
                    }
                }
                else -> {
                    val n = vm.novels
                    if (n == null || n.novels.isEmpty()) item { SoftCard { Text("No novels yet. Create one on the web dashboard.", color = Muted) } }
                    n?.novels?.forEach { nv ->
                        item(key = "nv_" + nv.id) { SectionTitle("📖 ${nv.title}", nv.topic) }
                        items(n.episodes.filter { it.novelId == nv.id }, key = { it.id }) { e ->
                            SoftCard {
                                Text("Episode ${e.n}: ${e.title}", fontWeight = FontWeight.Bold)
                                Text(if (e.status == "approved") "Published to students" else "Draft", color = if (e.status == "approved") Good else Muted, fontSize = 13.sp)
                                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Pill("Preview") { vm.openEpisode(e.id) }
                                    Pill(if (e.status == "approved") "Hide" else "Publish") { vm.approve(e.id, e.status != "approved") }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NewClassCard(vm: AppViewModel) {
    var name by remember { mutableStateOf("") }
    var form by remember { mutableIntStateOf(1) }
    SoftCard {
        Text("New class", fontWeight = FontWeight.Bold)
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            (1..5).forEach { f -> Pill("F$f", selected = form == f) { form = f } }
        }
        OutlinedTextField(name, { name = it.take(60) }, label = { Text("Class name, e.g. 1 Bestari") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp))
        BigButton("Create class", enabled = name.isNotBlank()) { vm.createClass(name.trim(), form); name = "" }
    }
}
