package com.tebakkata.live

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

/**
 * Membaca TikTok Live tanpa server eksternal: halaman live dibuka di WebView tersembunyi,
 * halaman itu sendiri yang membuat koneksi (beserta tanda tangannya) ke Webcast,
 * lalu assets/tiktok_hook.js meneruskan data yang lewat ke sini.
 */
@SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
class TikTokLiveClient(context: Context, username: String, private val listener: Listener) {

    interface Listener {
        fun onHost(host: JSONObject)
        fun onMessages(messages: JSONArray)
        fun onGift(gift: JSONObject)
        fun onLike(like: JSONObject)
        fun onStatus(state: String, text: String)
    }

    private val user = username.trim().removePrefix("@")
    private val url = "https://www.tiktok.com/@$user/live"
    private val main = Handler(Looper.getMainLooper())
    private val hook = context.assets.open("tiktok_hook.js").bufferedReader().use { it.readText() }
    val view = WebView(context)

    @Volatile private var running = false
    private var firstDataAt = 0L
    private var lastDataAt = 0L
    private var protocolChat = false
    private var hostSent = false
    private var startedAt = 0L

    private val seen = object : LinkedHashMap<String, Boolean>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Boolean>?) = size > 3000
    }

    init {
        with(view.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = true // video tidak diputar: hemat CPU & kuota
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = true
            displayZoomControls = false
            userAgentString =
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
        view.addJavascriptInterface(PageBridge(), "TTBridge")

        val early = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        if (early) WebViewCompat.addDocumentStartJavaScript(view, hook, setOf("https://www.tiktok.com"))
        view.webViewClient = object : WebViewClient() {
            // Tolak tautan "buka aplikasi" (snssdk://, intent://, market://).
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                request.url.scheme != "https"

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                if (!early) view.evaluateJavascript(hook, null)
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (!early) view.evaluateJavascript(hook, null)
            }
        }
    }

    private val watchdog = object : Runnable {
        override fun run() {
            if (!running) return
            val now = System.currentTimeMillis()
            if (firstDataAt == 0L && now - startedAt > 25000) {
                listener.onStatus("retry", "Buka halaman TikTok ▸")
            } else if (firstDataAt != 0L && now - lastDataAt > 90000) {
                listener.onStatus("retry", "Memuat ulang…")
                lastDataAt = now
                view.reload()
            }
            main.postDelayed(this, 5000)
        }
    }

    fun start() {
        if (!Regex("^[A-Za-z0-9._]{2,32}$").matches(user)) {
            listener.onStatus("fatal", "Username TikTok tidak valid.")
            return
        }
        running = true
        startedAt = System.currentTimeMillis()
        listener.onStatus("connecting", "Menghubungkan…")
        view.loadUrl(url)
        main.postDelayed(watchdog, 5000)
    }

    fun stop() {
        running = false
        main.removeCallbacks(watchdog)
        view.stopLoading()
        view.loadUrl("about:blank")
        view.destroy()
    }

    private fun alive() {
        lastDataAt = System.currentTimeMillis()
        if (firstDataAt == 0L) {
            firstDataAt = lastDataAt
            listener.onStatus("connected", "LIVE TikTok")
        }
    }

    /** Pesan pada detik-detik awal adalah riwayat chat, jadi tidak dihitung. */
    private fun isHistory() = System.currentTimeMillis() - firstDataAt < 3000

    private fun json(user: TikTokProto.User) = JSONObject()
        .put("id", "tt:" + user.id)
        .put("uniqueId", user.uniqueId)
        .put("name", user.nickname.ifEmpty { user.uniqueId })
        .put("avatar", user.avatar)

    private fun handle(events: List<TikTokProto.Event>) {
        alive()
        val chats = JSONArray()
        for (event in events) {
            if (seen.put(event.msgId, true) != null || isHistory()) continue
            when (event) {
                is TikTokProto.Event.Chat -> {
                    protocolChat = true
                    chats.put(json(event.user).put("text", event.text))
                }
                is TikTokProto.Event.Gift -> {
                    // Gift beruntun (type 1) baru dihitung sekali saat kombonya selesai.
                    if (event.type == 1 && !event.repeatEnd) continue
                    listener.onGift(
                        json(event.user)
                            .put("gift", event.name.ifEmpty { "Gift" })
                            .put("count", maxOf(event.repeatCount, 1))
                    )
                }
                is TikTokProto.Event.Like -> listener.onLike(json(event.user).put("count", event.count))
            }
        }
        if (chats.length() > 0) listener.onMessages(chats)
    }

    /** Hanya tiga fungsi ini yang terlihat oleh halaman TikTok. */
    private inner class PageBridge {
        @JavascriptInterface
        fun frame(base64: String, fromSocket: Boolean) {
            val events = try {
                TikTokProto.decode(Base64.decode(base64, Base64.DEFAULT), fromSocket)
            } catch (e: IllegalArgumentException) {
                return
            }
            main.post { if (running) handle(events) }
        }

        /** Cadangan: komentar yang terbaca dari tampilan halaman. */
        @JavascriptInterface
        fun dom(data: String) {
            main.post {
                if (!running) return@post
                try {
                    val list = JSONArray(data)
                    alive()
                    if (protocolChat || isHistory()) return@post
                    listener.onMessages(list)
                } catch (e: Exception) {
                    // data halaman tidak valid: abaikan
                }
            }
        }

        @JavascriptInterface
        fun room(data: String) {
            main.post {
                if (!running) return@post
                try {
                    val info = JSONObject(data)
                    if (!info.optString("uniqueId").equals(user, ignoreCase = true)) return@post
                    if (!hostSent) {
                        hostSent = true
                        listener.onHost(
                            JSONObject()
                                .put("id", "tt:" + info.optString("id"))
                                .put("uniqueId", info.optString("uniqueId"))
                                .put("name", info.optString("nickname").ifEmpty { user })
                                .put("avatar", info.optString("avatar"))
                        )
                    }
                    if (info.optInt("status") == 4 && firstDataAt == 0L) {
                        listener.onStatus("retry", "@$user belum live?")
                    }
                } catch (e: Exception) {
                    // abaikan
                }
            }
        }
    }
}
