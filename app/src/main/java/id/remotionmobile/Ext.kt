package id.remotionmobile

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

const val ORIGIN = "https://appassets.androidplatform.net"
private const val ESM = "https://esm.sh/"
private const val UA =
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36"

enum class Kind { REMOTION, LIB }

/** id = nama paket npm. defaultVersion kosong untuk REMOTION (ikut versi Remotion global). */
data class Ext(
    val id: String,
    val title: String,
    val desc: String,
    val kind: Kind,
    val defaultVersion: String = "",
    val needs: List<String> = emptyList(),
    val subpaths: List<String> = listOf(""),
)

private val BASE = listOf("remotion", "react", "react-dom")
private fun rm(n: String, desc: String, extra: List<String> = emptyList()) =
    Ext("@remotion/$n", "@remotion/$n", desc, Kind.REMOTION, "", BASE + extra)

val CATALOG = listOf(
    Ext("react", "React", "Wajib", Kind.LIB, "18.3.1", emptyList(), listOf("", "/jsx-runtime", "/jsx-dev-runtime")),
    Ext("react-dom", "React DOM", "Wajib", Kind.LIB, "18.3.1", listOf("react"), listOf("", "/client")),
    Ext("remotion", "Remotion", "Inti, wajib", Kind.REMOTION, "", listOf("react", "react-dom"), listOf("", "/version", "/no-react")),
    rm("web-renderer", "Renderer di browser, wajib"),
    rm("media", "<Video> dan <Audio>"),
    Ext("three", "three", "Library 3D", Kind.LIB, "0.169.0"),
    Ext("@react-three/fiber", "React Three Fiber", "Butuh React 18 untuk v8", Kind.LIB, "8.17.10", listOf("react", "react-dom", "three")),
    rm("three", "3D untuk Remotion", listOf("three", "@react-three/fiber")),
    Ext("lottie-web", "lottie-web", "Library Lottie", Kind.LIB, "5.12.2"),
    rm("lottie", "Lottie untuk Remotion", listOf("lottie-web")),
    Ext("@rive-app/canvas", "Rive canvas", "Library Rive", Kind.LIB, "2.21.6"),
    rm("rive", "Rive untuk Remotion", listOf("@rive-app/canvas")),
    rm("gif", "Tampilkan GIF"),
    rm("shapes", "Bentuk SVG"),
    rm("paths", "Utilitas SVG path"),
    rm("noise", "Noise 2D/3D/4D"),
    rm("transitions", "Transisi antar scene"),
    rm("motion-blur", "Motion blur"),
    rm("animation-utils", "Utilitas animasi"),
    rm("google-fonts", "Google Fonts"),
    rm("fonts", "Muat font kustom"),
    rm("layout-utils", "Ukur teks dan layout"),
    rm("media-utils", "Durasi dan waveform media"),
    rm("preload", "Preload aset"),
    rm("media-parser", "Parser metadata media"),
    rm("captions", "Util caption (tanpa Whisper)"),
    rm("webcodecs", "Konversi media via WebCodecs"),
)

fun byId(id: String) = CATALOG.first { it.id == id }
fun folder(id: String) = id.replace(Regex("[^A-Za-z0-9]"), "_")

private fun sha256(f: File): String {
    val md = MessageDigest.getInstance("SHA-256")
    f.inputStream().use { i ->
        val b = ByteArray(65536)
        while (true) { val n = i.read(b); if (n < 0) break; md.update(b, 0, n) }
    }
    return md.digest().joinToString("") { "%02x".format(it) }
}

private fun get(url: String, accept: String? = null): String {
    val c = URL(url).openConnection() as HttpURLConnection
    c.setRequestProperty("User-Agent", UA)
    if (accept != null) c.setRequestProperty("Accept", accept)
    c.connectTimeout = 20000
    c.readTimeout = 60000
    if (c.responseCode !in 200..299) throw IOException("HTTP ${c.responseCode} untuk $url")
    return c.inputStream.bufferedReader().use { it.readText() }
}

/** Daftar versi real-time dari registry publik. Blocking: panggil dari IO. */
object Registry {
    private fun enc(p: String) = p.replace("/", "%2F")

    fun latest(pkg: String): String =
        JSONObject(get("https://registry.npmjs.org/-/package/${enc(pkg)}/dist-tags")).getString("latest")

    fun versions(pkg: String): List<String> {
        val all = try { viaJsDelivr(pkg) } catch (t: Throwable) { viaRegistry(pkg) }
        return all.filter { !it.contains('-') }.sortedWith(SEMVER).reversed().take(40)
    }

    private fun viaJsDelivr(pkg: String): List<String> {
        val a = JSONObject(get("https://data.jsdelivr.com/v1/package/npm/$pkg")).getJSONArray("versions")
        return (0 until a.length()).map { val v = a.get(it); if (v is JSONObject) v.getString("version") else v.toString() }
    }

    private fun viaRegistry(pkg: String): List<String> {
        val v = JSONObject(get("https://registry.npmjs.org/${enc(pkg)}", "application/vnd.npm.install-v1+json"))
            .getJSONObject("versions")
        return v.keys().asSequence().toList()
    }

    private val SEMVER = Comparator<String> { a, b ->
        val x = a.split('.').map { it.toIntOrNull() ?: 0 }
        val y = b.split('.').map { it.toIntOrNull() ?: 0 }
        var r = 0
        for (i in 0 until maxOf(x.size, y.size)) {
            r = x.getOrElse(i) { 0 }.compareTo(y.getOrElse(i) { 0 })
            if (r != 0) break
        }
        r
    }
}

// from "/x", import "/x", import("/x"): semua impor absolut esm.sh
private val IMPORT = Regex("""((?:from|import)\s*\(?\s*)["'](/[^"']+)["']""")

private val BARE = Regex("""(?:from|import)\s*\(?\s*["']([^"'/.][^"']*)["']""")

private class Crawler(
    val dir: File,
    val base: String,
    val prefix: String,
    val files: JSONObject,
    val onFile: (Int) -> Unit = {},
) {
    val names = HashMap<String, String>()

    fun load(path: String): String {
        names[path]?.let { return it }
        if (names.size >= 400) throw IOException("Graf modul terlalu besar")
        val name = "$prefix${names.size}.js"
        names[path] = name // dicatat sebelum rekursi supaya impor melingkar aman
        val body = get(ESM + path.removePrefix("/"))
        val out = IMPORT.replace(body) { m ->
            m.groupValues[1] + "\"" + base + load(m.groupValues[2]) + "\""
        }
        val f = File(dir, name)
        f.writeText(out)
        files.put(name, sha256(f))
        onFile(names.size)
        return name
    }
}

// Paket LIB (CJS) harus menjadikan dirinya external untuk sub-path, supaya tidak ada salinan ganda.
// Paket REMOTION (ESM dengan chunk) tidak boleh: bundle-nya akan menunjuk ke file chunk internal.
private fun externalsFor(e: Ext, sub: String): String =
    (if (sub.isNotEmpty() && e.kind == Kind.LIB) listOf(e.id) + e.needs else e.needs).joinToString(",")

private fun entryPath(e: Ext, version: String, sub: String): String {
    val ex = externalsFor(e, sub)
    return "/${e.id}@$version$sub?bundle&target=es2022" + if (ex.isNotEmpty()) "&external=$ex" else ""
}

class ExtensionManager(ctx: Context) {
    val root = File(ctx.filesDir, "extensions").apply { mkdirs() }
    private val prefs = ctx.getSharedPreferences("ext", Context.MODE_PRIVATE)

    var remotionVersion: String?
        get() = prefs.getString("rv", null)
        set(v) { prefs.edit().putString("rv", v).apply() }

    var lastBad: List<String> = emptyList()
        private set

    private fun dir(id: String) = File(root, folder(id))
    private fun manifest(id: String) = File(dir(id), "manifest.json")

    fun isInstalled(id: String) = manifest(id).exists()
    fun installedVersions(): Map<String, String> =
        CATALOG.filter { isInstalled(it.id) }
            .associate { it.id to JSONObject(manifest(it.id).readText()).optString("version") }

    fun remove(id: String) { dir(id).deleteRecursively() }

    /**
     * Unduh satu paket pada versi tertentu beserta seluruh graf modulnya, tulis ulang semua impor
     * absolut ke file lokal, dan simpan hash SHA-256 tiap file. Paket singleton (react, remotion,
     * three, ...) dibiarkan sebagai bare import dan diselesaikan lewat import map.
     */
    suspend fun download(e: Ext, version: String, onProgress: (Float) -> Unit) = withContext(Dispatchers.IO) {
        val tmp = File(root, folder(e.id) + ".tmp").apply { deleteRecursively(); mkdirs() }
        try {
            val files = JSONObject()
            val entries = JSONObject()
            val cr = Crawler(tmp, "$ORIGIN/ext/${folder(e.id)}/", "m", files) { n -> onProgress(minOf(0.95f, n / 30f)) }
            // Sub-path pertama wajib. Sisanya opsional: kalau gagal diunduh, dilewati.
            for ((i, sub) in e.subpaths.withIndex()) {
                try {
                    entries.put(e.id + sub, cr.load(entryPath(e, version, sub)))
                } catch (t: Throwable) {
                    if (i == 0) throw t
                }
            }
            File(tmp, "manifest.json").writeText(
                JSONObject().put("version", version).put("files", files).put("entries", entries).toString()
            )
            dir(e.id).deleteRecursively()
            if (!tmp.renameTo(dir(e.id))) throw IOException("Gagal menyimpan ekstensi")
            onProgress(1f)
        } catch (t: Throwable) {
            tmp.deleteRecursively()
            throw t
        }
    }

    /** Spesifier bare yang dipakai file-file ekstensi. */
    private fun scanBare(): Set<String> {
        val found = LinkedHashSet<String>()
        for (e in CATALOG) {
            if (!isInstalled(e.id)) continue
            dir(e.id).listFiles { f -> f.name.endsWith(".js") }?.forEach { f ->
                for (m in BARE.findAll(f.readText())) {
                    val s = m.groupValues[1]
                    if (!s.contains(':')) found += s
                }
            }
        }
        return found
    }

    private fun mappedKeys(): Set<String> =
        JSONObject(importMap()).getJSONObject("imports").keys().asSequence().toSet()

    private fun addEntry(e: Ext, sub: String) {
        val d = dir(e.id)
        val m = JSONObject(manifest(e.id).readText())
        val files = m.getJSONObject("files")
        val entries = m.getJSONObject("entries")
        val cr = Crawler(d, "$ORIGIN/ext/${folder(e.id)}/", "h${files.length()}_", files)
        entries.put(e.id + sub, cr.load(entryPath(e, m.getString("version"), sub)))
        manifest(e.id).writeText(m.toString())
    }

    /**
     * Cari spesifier bare yang dipakai ekstensi tapi belum ada di import map. Kalau itu sub-path dari
     * paket terpasang (misal remotion/no-react), unduh otomatis. Mengembalikan yang tetap tak terpetakan.
     */
    suspend fun heal(): List<String> = withContext(Dispatchers.IO) {
        val failed = HashSet<String>()
        for (round in 0 until 3) {
            val need = scanBare() - mappedKeys() - failed
            if (need.isEmpty()) break
            for (s in need) {
                val owner = CATALOG.firstOrNull { isInstalled(it.id) && s.startsWith(it.id + "/") }
                if (owner == null) { failed += s; continue }
                try { addEntry(owner, s.removePrefix(owner.id)) } catch (t: Throwable) { failed += s }
            }
        }
        (scanBare() - mappedKeys()).toList()
    }

    /** Import map. Ekstensi yang file-nya berubah (hash tak cocok) tidak dimuat dan masuk lastBad. */
    fun importMap(): String {
        val imports = JSONObject()
        val bad = ArrayList<String>()
        for (e in CATALOG) {
            if (!isInstalled(e.id)) continue
            val d = dir(e.id)
            val m = JSONObject(manifest(e.id).readText())
            val files = m.getJSONObject("files")
            val ok = files.keys().asSequence().all { n ->
                File(d, n).let { it.exists() && sha256(it) == files.getString(n) }
            }
            if (!ok) { bad += e.id; continue }
            val en = m.getJSONObject("entries")
            for (k in en.keys()) imports.put(k, "$ORIGIN/ext/${folder(e.id)}/${en.getString(k)}")
        }
        lastBad = bad
        return JSONObject().put("imports", imports).toString()
    }
}
