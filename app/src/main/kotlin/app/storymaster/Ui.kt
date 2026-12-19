package app.storymaster

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

val Indigo = Color(0xFF4F46E5)
val IndigoDark = Color(0xFF3730A3)
val IndigoSoft = Color(0xFFE8E9F7)
val Amber = Color(0xFFF59E0B)
val Mint = Color(0xFF0F766E)
val Ink = Color(0xFF1D2433)
val Muted = Color(0xFF667085)
val Paper = Color(0xFFF6F7FB)
val Good = Color(0xFF16A34A)
val Bad = Color(0xFFDC2626)

@Composable
fun StoryTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = lightColorScheme(primary = Indigo, secondary = Amber, background = Paper, surface = Color.White, onSurface = Ink),
        content = content,
    )
}

@Composable
fun SoftCard(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val m = if (onClick != null) modifier.fillMaxWidth().clickable { onClick() } else modifier.fillMaxWidth()
    Card(
        modifier = m, shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) { Column(Modifier.padding(16.dp), content = content) }
}

@Composable
fun Header(title: String, subtitle: String? = null, onBack: (() -> Unit)? = null, trailing: @Composable () -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().background(Indigo).statusBarsPadding().padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            Text("‹", color = Color.White, fontSize = 32.sp, modifier = Modifier.clickable { onBack() }.padding(horizontal = 10.dp))
        }
        Column(Modifier.weight(1f).padding(start = if (onBack == null) 6.dp else 0.dp)) {
            Text(title, color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.Bold, maxLines = 1)
            if (subtitle != null) Text(subtitle, color = Color(0xFFD9DBFF), fontSize = 13.sp, maxLines = 1)
        }
        trailing()
    }
}

@Composable
fun Pill(text: String, selected: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val bg = if (selected) Indigo else IndigoSoft
    val fg = if (selected) Color.White else if (enabled) IndigoDark else Muted
    Box(
        Modifier.background(bg, RoundedCornerShape(50)).clickable { onClick() }.padding(horizontal = 14.dp, vertical = 9.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = fg, fontSize = 14.sp, fontWeight = FontWeight.Medium) }
}

@Composable
fun BigButton(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Button(
        onClick = onClick, enabled = enabled, modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp), colors = ButtonDefaults.buttonColors(containerColor = Indigo),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = 13.dp),
    ) { Text(text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
}

@Composable
fun Spinner() {
    Box(Modifier.fillMaxSize().background(Color(0x66FFFFFF)), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = Indigo)
    }
}

/** Friendly message bar at the bottom; disappears by itself. */
@Composable
fun Toast(message: String?, onDone: () -> Unit) {
    LaunchedEffect(message) { if (message != null) { delay(4500); onDone() } }
    if (message != null) {
        Box(Modifier.fillMaxSize().padding(16.dp), contentAlignment = Alignment.BottomCenter) {
            Box(Modifier.background(Ink, RoundedCornerShape(14.dp)).clickable { onDone() }.padding(horizontal = 16.dp, vertical = 12.dp)) {
                Text(message, color = Color.White, fontSize = 14.sp)
            }
        }
    }
}

@Composable
fun SectionTitle(text: String, hint: String? = null) {
    Column(Modifier.padding(top = 8.dp, bottom = 6.dp)) {
        Text(text, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Ink)
        if (hint != null) Text(hint, fontSize = 13.sp, color = Muted)
    }
}

@Composable
fun GapColumn(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
}
