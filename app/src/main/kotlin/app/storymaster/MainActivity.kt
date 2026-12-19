package app.storymaster

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.background
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color

class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            StoryTheme {
                Box(Modifier.fillMaxSize().background(Paper)) {
                    LaunchedEffect(Unit) {
                        if (vm.store.token.isNotEmpty()) { if (vm.isTeacher) vm.loadTeacher() else vm.loadHome() }
                    }
                    BackHandler(enabled = vm.screen != Screen.Login && vm.screen != Screen.Home && vm.screen != Screen.Teacher) {
                        when (vm.screen) {
                            Screen.Episode -> vm.closeEpisode()
                            Screen.Lesson -> { vm.resetLesson(); vm.screen = Screen.Teacher }
                            Screen.Settings -> { vm.screen = Screen.Teacher; vm.loadTeacher() }
                            else -> {}
                        }
                    }
                    when (vm.screen) {
                        Screen.Login -> LoginScreen(vm)
                        Screen.Home -> HomeScreen(vm)
                        Screen.Teacher -> TeacherScreen(vm)
                        Screen.Episode -> EpisodeScreen(vm)
                        Screen.Lesson -> LessonScreen(vm)
                        Screen.Settings -> SettingsScreen(vm)
                    }
                    if (vm.busy) Spinner()
                    Toast(vm.message) { vm.message = null }
                }
            }
        }
    }
}
