package id.remotionmobile

import android.os.Bundle
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val st = AppState(applicationContext)
        val web = WebView(this)
        st.setup(web)
        setContent { MaterialTheme(colorScheme = darkColorScheme()) { App(st) } }
        // WebView renderer ditempel di luar Compose (1x1 px), supaya tidak menutupi UI
        addContentView(web, ViewGroup.LayoutParams(1, 1))
    }
}

@Composable
fun App(st: AppState) {
    var tab by remember { mutableIntStateOf(0) }
    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentColor = MaterialTheme.colorScheme.onBackground,
        bottomBar = {
        NavigationBar {
            NavigationBarItem(tab == 0, { tab = 0 }, { Icon(Icons.Filled.PlayArrow, null) }, label = { Text("Render") })
            NavigationBarItem(tab == 1, { tab = 1 }, { Icon(Icons.Filled.Add, null) }, label = { Text("Ekstensi") })
        }
    }) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            if (tab == 0) RenderTab(st) else ExtTab(st)
        }
        VersionDialog(st)
    }
}

@Composable
fun RenderTab(st: AppState) {
    val scope = rememberCoroutineScope()
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { u ->
        if (u != null) scope.launch(Dispatchers.IO) {
            runCatching { st.importProject(u) }.onFailure { st.msg("Gagal impor: ${it.message}") }
        }
    }
    Column(
        Modifier.fillMaxSize().padding(16.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Remotion Mobile", style = MaterialTheme.typography.headlineSmall)
        Button(
            onClick = { pick.launch(arrayOf("application/zip", "application/x-zip-compressed", "application/octet-stream")) },
            enabled = !st.rendering
        ) { Text(if (st.projectReady) "Ganti proyek (.zip)" else "Pilih proyek (.zip)") }

        Text("Resolusi")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(0.5f to "50%", 0.75f to "75%", 1f to "100% (asli)").forEach { (v, label) ->
                FilterChip(st.scale == v, { st.scale = v }, { Text(label) })
            }
        }
        Text("Bitrate")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(2, 4, 8, 12).forEach { mb ->
                FilterChip(st.bitrate == mb, { st.bitrate = mb }, { Text("$mb Mbps") })
            }
        }
        Text("FPS: ikut proyek", style = MaterialTheme.typography.bodySmall)
        Button(onClick = { st.startRender(scope) }, enabled = !st.rendering && st.projectReady) { Text("Render") }
        if (st.rendering) LinearProgressIndicator(progress = { st.progress }, modifier = Modifier.fillMaxWidth())
        Text(st.status)
    }
}

@Composable
fun ExtTab(st: AppState) {
    val scope = rememberCoroutineScope()
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Text("Ekstensi", style = MaterialTheme.typography.headlineSmall)
            Text(st.status, style = MaterialTheme.typography.bodySmall)
            st.mismatch()?.let {
                Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }
            Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { st.installBasics(scope) }) { Text("Pasang paket wajib") }
                OutlinedButton(onClick = { st.checkLatest(scope) }) { Text("Cek versi terbaru") }
            }
            Row(Modifier.padding(top = 4.dp)) {
                Text("Remotion: v${st.remotionVersion ?: "-"}", Modifier.padding(top = 12.dp))
                TextButton(onClick = { st.openRemotionVersions(scope) }) { Text("Ganti semua") }
            }
        }
        items(CATALOG, key = { it.id }) { e ->
            val ver = st.installed[e.id]
            val newest = st.latest[e.id]
            val p = st.busy[e.id]
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp)) {
                    Text(e.title + if (ver != null) "  v$ver" else "", fontWeight = FontWeight.Bold)
                    Text(e.desc, style = MaterialTheme.typography.bodySmall)
                    if (newest != null) Text("Terbaru: v$newest", style = MaterialTheme.typography.bodySmall)
                    if (p != null) {
                        LinearProgressIndicator(progress = { p }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                    } else {
                        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (ver == null) Button(onClick = { st.install(e, null, scope) }) { Text("Download") }
                            OutlinedButton(onClick = { st.openVersions(e, scope) }) { Text(if (ver == null) "Pilih versi" else "Ganti versi") }
                            if (ver != null) OutlinedButton(onClick = { st.remove(e) }) { Text("Hapus") }
                        }
                        if (ver != null && newest != null && newest != ver) {
                            Button(
                                onClick = {
                                    if (e.kind == Kind.REMOTION) st.setRemotion(newest, scope) else st.install(e, newest, scope)
                                },
                                modifier = Modifier.padding(top = 6.dp)
                            ) { Text(if (e.kind == Kind.REMOTION) "Update semua Remotion ke v$newest" else "Update ke v$newest") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun VersionDialog(st: AppState) {
    val d = st.dialog ?: return
    AlertDialog(
        onDismissRequest = { st.dialog = null },
        confirmButton = { TextButton(onClick = { st.dialog = null }) { Text("Tutup") } },
        title = { Text(d.title) },
        text = {
            val list = d.versions
            if (list == null) {
                CircularProgressIndicator()
            } else {
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(list) { v ->
                        TextButton(
                            onClick = { st.dialog = null; d.onPick(v) },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text(if (v == d.current) "v$v (terpasang)" else "v$v") }
                    }
                }
            }
        }
    )
}
