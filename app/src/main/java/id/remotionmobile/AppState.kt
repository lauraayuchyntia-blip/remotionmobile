package id.remotionmobile

import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.*
import androidx.compose.runtime.*
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewAssetLoader.InternalStoragePathHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.util.zip.ZipInputStream

class DialogState(
    val title: String,
    val versions: List<String>?,   // null = masih memuat
    val current: String?,
    val onPick: (String) -> Unit,
)

class AppState(private val ctx: Context) {
    val mgr = ExtensionManager(ctx)
    private val main = Handler(Looper.getMainLooper())
    private val projectDir = File(ctx.filesDir, "project").apply { mkdirs() }
    private val outFile = File(ctx.cacheDir, "render.mp4")
    private var out: FileOutputStream? = null
    private lateinit var web: WebView
    @Volatile private var pendingMap = "{\"imports\":{}}"

    var status by mutableStateOf("Siap.")
    var progress by mutableFloatStateOf(0f)
    var rendering by mutableStateOf(false)
    var projectReady by mutableStateOf(File(projectDir, "project.js").exists())
    var bitrate by mutableIntStateOf(8) // Mbps
    var scale by mutableFloatStateOf(1f)

    var installed by mutableStateOf(mgr.installedVersions())      // id -> versi
    var remotionVersion by mutableStateOf(mgr.remotionVersion)
    val latest = mutableStateMapOf<String, String>()                // id -> versi terbaru (real-time)
    val busy = mutableStateMapOf<String, Float>()
    var dialog by mutableStateOf<DialogState?>(null)

    fun msg(s: String) { main.post { status = s } }

    fun mismatch(): String? {
        val vs = installed.filterKeys { byId(it).kind == Kind.REMOTION }.values.toSet()
        return if (vs.size > 1) "Versi Remotion tidak seragam: ${vs.sorted().joinToString()}" else null
    }

    // ---------- Render ----------

    inner class Bridge {
        @JavascriptInterface fun info(t: String) { infoLine = t }
        @JavascriptInterface fun progress(p: Float) = main.post {
            progress = p
            val pct = "Merender ${(p * 100).toInt()}%"
            status = if (infoLine.isEmpty()) pct else "$infoLine\n$pct"
        }
        @JavascriptInterface fun chunk(b64: String) { out?.write(Base64.decode(b64, Base64.DEFAULT)) }
        @JavascriptInterface fun done() { out?.close(); out = null; saveToGallery() }
        @JavascriptInterface fun error(m: String) = main.post {
            out?.close(); out = null; rendering = false
            status = "Gagal: $m" + if (warn.isNotEmpty()) "\n\nSpesifier belum terpetakan: $warn" else ""
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun setup(w: WebView) {
        web = w
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/ext/", InternalStoragePathHandler(ctx, mgr.root))
            .addPathHandler("/project/", InternalStoragePathHandler(ctx, projectDir))
            .build()
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
        }
        WebView.setWebContentsDebuggingEnabled(true)
        w.addJavascriptInterface(Bridge(), "Android")
        w.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                Log.d("RemotionWeb", "${m.messageLevel()}: ${m.message()}")
                return true
            }
        }
        w.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
                val u = r.url
                if (u.host == "appassets.androidplatform.net" && u.path == "/app/renderer.html") {
                    val html = ctx.assets.open("renderer.html").bufferedReader().readText()
                        .replace("__IMPORTMAP__", pendingMap)
                    return WebResourceResponse("text/html", "utf-8", html.byteInputStream())
                }
                return loader.shouldInterceptRequest(u)
            }
        }
    }

    private fun isStandalone(): Boolean = runCatching {
        File(projectDir, "project.js").inputStream().use {
            val b = ByteArray(200)
            val n = it.read(b)
            String(b, 0, maxOf(n, 0)).contains("REMOTION_MOBILE_STANDALONE")
        }
    }.getOrDefault(false)

    @Volatile private var warn = ""
    @Volatile private var infoLine = ""

    fun startRender(scope: CoroutineScope) {
        if (!projectReady) { status = "Pilih proyek dulu."; return }
        val standalone = isStandalone()
        if (!standalone) {
            val miss = listOf("react", "react-dom", "remotion", "@remotion/web-renderer").filter { !mgr.isInstalled(it) }
            if (miss.isNotEmpty()) { status = "Pasang dulu di tab Ekstensi: ${miss.joinToString()}"; return }
        }
        rendering = true; progress = 0f; status = "Memeriksa ekstensi…"
        scope.launch {
            warn = ""; infoLine = ""
            if (standalone) {
                pendingMap = "{\"imports\":{}}"
            } else {
                val left = try { mgr.heal() } catch (t: Throwable) { emptyList<String>() }
                warn = left.joinToString()
                pendingMap = mgr.importMap()
                if (mgr.lastBad.isNotEmpty()) {
                    rendering = false
                    status = "Ekstensi rusak (hash tidak cocok), unduh ulang: ${mgr.lastBad.joinToString()}"
                    return@launch
                }
            }
            status = "Memulai…"
            out?.close(); out = FileOutputStream(outFile)
            web.clearCache(true)
            web.loadUrl("$ORIGIN/app/renderer.html?br=${bitrate * 1_000_000}&scale=$scale")
        }
    }

    private fun saveToGallery() {
        try {
            val v = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, "remotion_${System.currentTimeMillis()}.mp4")
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, "Movies/RemotionMobile")
            }
            val uri = ctx.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, v)!!
            ctx.contentResolver.openOutputStream(uri)!!.use { o -> outFile.inputStream().use { it.copyTo(o) } }
            main.post { rendering = false; progress = 1f; status = "Selesai. Tersimpan di Movies/RemotionMobile." }
        } catch (t: Throwable) {
            main.post { rendering = false; status = "Gagal menyimpan: ${t.message}" }
        }
    }

    fun importProject(uri: Uri) {
        projectDir.deleteRecursively(); projectDir.mkdirs()
        val base = projectDir.canonicalPath + File.separator
        ctx.contentResolver.openInputStream(uri)!!.use { ins ->
            ZipInputStream(ins).use { z ->
                var e = z.nextEntry
                while (e != null) {
                    val f = File(projectDir, e.name).canonicalFile
                    if (!f.path.startsWith(base)) throw SecurityException("Path zip tidak valid")
                    if (e.isDirectory) f.mkdirs() else { f.parentFile?.mkdirs(); f.outputStream().use { z.copyTo(it) } }
                    e = z.nextEntry
                }
            }
        }
        val ok = File(projectDir, "project.js").exists()
        main.post { projectReady = ok; status = if (ok) "Proyek dimuat." else "project.js tidak ada di root zip." }
    }

    // ---------- Ekstensi ----------

    private suspend fun defaultVer(e: Ext): String {
        if (e.kind != Kind.REMOTION) return e.defaultVersion
        mgr.remotionVersion?.let { return it }
        val v = withContext(Dispatchers.IO) { Registry.latest("remotion") }
        mgr.remotionVersion = v; remotionVersion = v
        return v
    }

    private suspend fun fetchExt(e: Ext, ver: String) {
        for (n in e.needs) { val d = byId(n); if (!mgr.isInstalled(n)) fetchExt(d, defaultVer(d)) }
        busy[e.id] = 0f
        try { mgr.download(e, ver) { busy[e.id] = it } } finally { busy.remove(e.id) }
        installed = mgr.installedVersions()
    }

    fun install(e: Ext, v: String?, scope: CoroutineScope) {
        scope.launch {
            try { fetchExt(e, v ?: defaultVer(e)); status = "${e.title} terpasang." }
            catch (t: Throwable) { status = "Unduh ${e.title} gagal: ${t.message}" }
        }
    }

    fun installBasics(scope: CoroutineScope) {
        scope.launch {
            try {
                for (id in listOf("@remotion/web-renderer", "@remotion/media")) { val e = byId(id); fetchExt(e, defaultVer(e)) }
                status = "Paket wajib terpasang."
            } catch (t: Throwable) { status = "Unduh gagal: ${t.message}" }
        }
    }

    fun remove(e: Ext) { mgr.remove(e.id); installed = mgr.installedVersions() }

    // Pasang ulang semua paket Remotion yang sudah terpasang ke satu versi.
    fun setRemotion(v: String, scope: CoroutineScope) {
        scope.launch {
            mgr.remotionVersion = v; remotionVersion = v
            try {
                for (e in CATALOG.filter { it.kind == Kind.REMOTION && it.id in installed }) fetchExt(e, v)
                status = "Semua paket Remotion ada di v$v."
            } catch (t: Throwable) { status = "Gagal menyamakan versi: ${t.message}" }
        }
    }

    private fun loadVersions(pkg: String, scope: CoroutineScope) {
        scope.launch {
            try {
                val l = withContext(Dispatchers.IO) { Registry.versions(pkg) }
                dialog = dialog?.let { DialogState(it.title, l, it.current, it.onPick) }
            } catch (t: Throwable) { dialog = null; status = "Gagal ambil daftar versi: ${t.message}" }
        }
    }

    fun openVersions(e: Ext, scope: CoroutineScope) {
        dialog = DialogState(e.title, null, installed[e.id]) { v -> install(e, v, scope) }
        loadVersions(e.id, scope)
    }

    fun openRemotionVersions(scope: CoroutineScope) {
        dialog = DialogState("Versi Remotion (semua paket)", null, remotionVersion) { v -> setRemotion(v, scope) }
        loadVersions("remotion", scope)
    }

    fun checkLatest(scope: CoroutineScope) {
        scope.launch {
            status = "Mengecek versi terbaru…"
            CATALOG.chunked(6).forEach { chunk ->
                chunk.map { e ->
                    async(Dispatchers.IO) { runCatching { Registry.latest(e.id) }.getOrNull()?.let { latest[e.id] = it } }
                }.awaitAll()
            }
            val missing = CATALOG.count { it.id !in latest }
            status = if (missing == 0) "Versi terbaru dimuat." else "Versi terbaru dimuat, $missing paket gagal dicek."
        }
    }
}
