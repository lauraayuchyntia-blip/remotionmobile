package com.tebakkata.live

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Membaca live chat tanpa API key milik pengguna: ambil continuation token dari
 * halaman YouTube, lalu polling endpoint InnerTube tiap 2,5 detik.
 */
class YouTubeChatClient(
    private val link: String,
    private val listener: Listener,
    private val base: String = "https://www.youtube.com"
) {

    interface Listener {
        fun onHost(host: JSONObject)
        fun onMessages(messages: JSONArray)
        fun onStatus(state: String, text: String)
        fun onGift(gift: JSONObject) {}
    }

    private class Session(
        var continuation: String,
        val apiKey: String?,
        val context: JSONObject,
        val fallbacks: MutableList<String>,
        val referer: String
    ) {
        var apiFailures = 0
        var usePage = false // true = baca chat dari halaman live_chat, bukan dari API
    }

    @Volatile
    private var running = false
    private var thread: Thread? = null

    private val seen = object : LinkedHashMap<String, Boolean>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Boolean>?) = size > 2000
    }

    fun start() {
        running = true
        thread = Thread({ loop() }, "yt-chat").also { it.start() }
    }

    fun stop() {
        running = false
        thread?.interrupt()
    }

    private fun loop() {
        val videoId = YouTubeParser.videoId(link)
        if (videoId == null) {
            status("fatal", "Link YouTube tidak dikenali.")
            return
        }
        var session: Session? = null
        var everConnected = false
        var failures = 0

        while (running) {
            val started = System.currentTimeMillis()
            try {
                val current = session
                if (current == null) {
                    status("connecting", "Menghubungkan…")
                    session = open(videoId)
                    // Batch pertama berisi riwayat chat; dibuang agar tidak dihitung tebakan.
                    firstPoll(session)
                    everConnected = true
                    status("connected", "LIVE")
                } else if (current.usePage) {
                    pollPage(current)
                    if (failures > 0) status("connected", "LIVE (cadangan)")
                } else {
                    try {
                        poll(current, deliver = true)
                        current.apiFailures = 0
                        if (failures > 0) status("connected", "LIVE")
                    } catch (e: Exception) {
                        if (!running) return
                        if (++current.apiFailures < 2) throw e
                        pollPage(current) // kalau ini juga gagal, errornya ditampilkan
                        current.usePage = true
                        status("connected", "LIVE (cadangan)")
                    }
                }
                failures = 0
            } catch (e: FatalException) {
                status("fatal", e.message ?: "Gagal terhubung.")
                return
            } catch (e: Exception) {
                if (!running) return
                failures++
                if (!everConnected && failures >= 3) {
                    status("fatal", "Gagal terhubung: ${e.message}")
                    return
                }
                status("retry", "Gagal: ${e.message}".take(42))
                if (failures >= 3) session = null // token basi: ambil ulang dari halaman
            }
            val wait = if (failures > 0) minOf(2500L * failures, 15000L)
            else 2500L - (System.currentTimeMillis() - started)
            try {
                Thread.sleep(maxOf(wait, 200L))
            } catch (e: InterruptedException) {
                return
            }
        }
    }

    private class FatalException(message: String) : Exception(message)

    private fun open(videoId: String): Session {
        val watchUrl = "$base/watch?v=$videoId&hl=id&gl=ID"
        val watchHtml = request(watchUrl)
        val watch = YouTubeParser.embeddedJson(watchHtml, "ytInitialData")
        val player = YouTubeParser.embeddedJson(watchHtml, "ytInitialPlayerResponse")
        listener.onHost(YouTubeParser.host(watch, player))
        if (watch != null && YouTubeParser.isReplay(watch)) throw FatalException(REPLAY)

        // Token dari halaman watch ditujukan untuk halaman live_chat, bukan langsung ke
        // get_live_chat. Jadi buka dulu halaman chat-nya dan ambil token dari sana.
        val watchToken = watch?.let { YouTubeParser.initialContinuation(it) }
        var chatUrl = if (watchToken != null) {
            "$base/live_chat?continuation=$watchToken"
        } else {
            "$base/live_chat?is_popout=1&v=$videoId"
        }
        var chatHtml = request(chatUrl)
        var chat = YouTubeParser.embeddedJson(chatHtml, "ytInitialData")

        if (watchToken == null) {
            // Pindah dari "Top chat" ke "Live chat" (semua pesan).
            val all = chat?.let { YouTubeParser.initialContinuation(it) }
            if (all != null) {
                chatUrl = "$base/live_chat?continuation=$all"
                chatHtml = request(chatUrl)
                chat = YouTubeParser.embeddedJson(chatHtml, "ytInitialData")
            }
        }
        if (chat != null && YouTubeParser.isReplay(chat)) throw FatalException(REPLAY)

        val tokens = mutableListOf<String>()
        chat?.let { rendererToken(it) }?.let { tokens.add(it) }
        watchToken?.let { tokens.add(it) }
        watch?.let { rendererToken(it) }?.let { tokens.add(it) }
        val candidates = tokens.distinct().toMutableList()
        if (candidates.isEmpty()) {
            throw FatalException("Live chat tidak ditemukan. Pastikan live sedang berjalan, chat aktif, dan tidak private.")
        }

        chat?.let { fresh(pageBatch(it)) }

        val html = if (chatHtml.contains("INNERTUBE_CLIENT_VERSION")) chatHtml else watchHtml
        return Session(
            candidates.removeAt(0),
            YouTubeParser.configValue(html, "INNERTUBE_API_KEY"), // kunci publik bawaan halaman web
            innertubeContext(html),
            candidates,
            chatUrl
        )
    }

    /** Token pada liveChatRenderer.continuations (bukan token menu filter). */
    private fun rendererToken(data: JSONObject): String? {
        val list = YouTubeParser.findFirst(data, "liveChatRenderer")?.optJSONArray("continuations") ?: return null
        for (key in listOf("invalidationContinuationData", "timedContinuationData", "reloadContinuationData")) {
            for (i in 0 until list.length()) {
                val token = list.optJSONObject(i)?.optJSONObject(key)?.optString("continuation").orEmpty()
                if (token.isNotEmpty()) return token
            }
        }
        return null
    }

    /** Pakai INNERTUBE_CONTEXT asli dari halaman; kalau tidak ada, rakit versi minimal. */
    private fun innertubeContext(html: String): JSONObject {
        val match = Regex("\"INNERTUBE_CONTEXT\"\\s*:\\s*\\{").find(html)
        if (match != null) {
            try {
                val found = JSONTokener(html.substring(match.range.last)).nextValue()
                if (found is JSONObject && found.has("client")) return found
            } catch (e: JSONException) {
                // lanjut ke versi minimal
            }
        }
        val client = JSONObject()
            .put("clientName", "WEB")
            .put("clientVersion", YouTubeParser.configValue(html, "INNERTUBE_CLIENT_VERSION") ?: "2.20260101.00.00")
            .put("hl", "id")
            .put("gl", "ID")
        YouTubeParser.configValue(html, "VISITOR_DATA")?.let { client.put("visitorData", it) }
        return JSONObject().put("client", client)
    }

    /** Coba tiap kandidat token sampai ada yang diterima YouTube. */
    private fun firstPoll(session: Session) {
        while (true) {
            try {
                poll(session, deliver = false)
                return
            } catch (e: IOException) {
                if (session.fallbacks.isEmpty()) throw e
                session.continuation = session.fallbacks.removeAt(0)
            }
        }
    }

    private fun poll(session: Session, deliver: Boolean) {
        var url = "$base/youtubei/v1/live_chat/get_live_chat?prettyPrint=false"
        session.apiKey?.let { url += "&key=$it" }
        val body = JSONObject()
            .put("context", session.context)
            .put("continuation", session.continuation)
        val client = session.context.optJSONObject("client")
        val headers = mutableMapOf(
            "Origin" to base,
            "Referer" to session.referer,
            "X-Youtube-Client-Name" to "1",
            "X-Youtube-Client-Version" to client?.optString("clientVersion").orEmpty()
        )
        val visitor = client?.optString("visitorData").orEmpty()
        if (visitor.isNotEmpty()) headers["X-Goog-Visitor-Id"] = visitor
        val batch = YouTubeParser.batch(JSONObject(request(url, body.toString(), headers)))
        session.continuation = batch.continuation ?: throw IOException("Token live chat habis")
        val messages = fresh(batch)
        if (deliver) deliver(messages)
    }

    /** Cadangan: muat ulang halaman live chat dan ambil pesan terbaru yang tertanam di dalamnya. */
    private fun pollPage(session: Session) {
        val data = YouTubeParser.embeddedJson(request(session.referer), "ytInitialData")
        if (data == null || YouTubeParser.findFirst(data, "liveChatRenderer") == null) {
            throw IOException("Halaman live chat kosong")
        }
        val messages = fresh(pageBatch(data))
        deliver(messages)
    }

    private fun pageBatch(data: JSONObject): YouTubeParser.Batch {
        val renderer = YouTubeParser.findFirst(data, "liveChatRenderer") ?: JSONObject()
        return YouTubeParser.batch(
            JSONObject().put("continuationContents", JSONObject().put("liveChatContinuation", renderer))
        )
    }

    private val authorIds = HashMap<String, String>() // nama -> ID channel, untuk pengirim gift

    /** Pisahkan komentar dan gift. */
    private fun deliver(messages: JSONArray) {
        if (!running) return
        val chats = JSONArray()
        for (i in 0 until messages.length()) {
            val message = messages.getJSONObject(i)
            val name = message.optString("name").trim()
            if (message.has("gift")) {
                if (message.optString("id").isEmpty()) message.put("id", authorIds[name] ?: "yt:$name")
                listener.onGift(message.put("count", 1))
            } else {
                authorIds[name] = message.optString("id")
                chats.put(message)
            }
        }
        if (chats.length() > 0) listener.onMessages(chats)
    }

    /** Buang pesan yang sudah pernah diproses. */
    private fun fresh(batch: YouTubeParser.Batch): JSONArray {
        val out = JSONArray()
        for (i in 0 until batch.messages.length()) {
            val message = batch.messages.getJSONObject(i)
            if (seen.put(message.optString("msgId"), true) == null) out.put(message)
        }
        return out
    }

    private fun request(url: String, post: String? = null, headers: Map<String, String> = emptyMap()): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 10000
            conn.readTimeout = 10000
            conn.setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
            )
            conn.setRequestProperty("Accept-Language", "id-ID,id;q=0.9,en;q=0.8")
            conn.setRequestProperty("Cookie", "SOCS=CAI; CONSENT=YES+1") // lewati halaman persetujuan cookie
            headers.forEach { (name, value) -> conn.setRequestProperty(name, value) }
            if (post != null) {
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(post.toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                val detail = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val reason = Regex("\"message\"\\s*:\\s*\"([^\"]+)\"").find(detail)?.groupValues?.get(1).orEmpty()
                val step = if (post != null) "ambil chat" else "buka halaman"
                throw IOException("HTTP $code saat $step $reason".trim())
            }
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private companion object {
        const val REPLAY = "Live sudah selesai (hanya ada replay chat)."
    }

    private fun status(state: String, text: String) {
        if (running) listener.onStatus(state, text)
    }
}
