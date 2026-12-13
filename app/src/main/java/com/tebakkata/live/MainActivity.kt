package com.tebakkata.live

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.Gravity
import android.widget.Button
import android.widget.FrameLayout
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

class MainActivity : Activity() {

    private lateinit var web: WebView
    private var chat: YouTubeChatClient? = null
    private var tiktok: TikTokLiveClient? = null
    private lateinit var root: FrameLayout
    private lateinit var back: Button
    private val songs = Executors.newSingleThreadExecutor()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        web = WebView(this)
        web.setBackgroundColor(0xFF000000.toInt())
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            textZoom = 100 // abaikan pengaturan font besar sistem agar layout tidak pecah
        }
        // Halaman game hanya aset lokal; navigasi ke luar diblokir.
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                !request.url.toString().startsWith("file:///android_asset/")

            // Pindah antara Tebak Kata dan Arcade: putuskan koneksi live yang lama.
            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) = stopClients()
        }
        web.addJavascriptInterface(Bridge(), "Android")
        // Halaman TikTok ditaruh DI BAWAH game: tetap berjalan tapi tidak terlihat.
        root = FrameLayout(this)
        root.addView(web)
        back = Button(this).apply {
            text = "◀ Kembali ke game"
            visibility = View.GONE
            setOnClickListener { showTikTokPage(false) }
        }
        root.addView(
            back,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            )
        )
        setContentView(root)
        web.loadUrl("file:///android_asset/index.html")
    }

    /** Kirim event ke JavaScript. */
    private fun emit(function: String, json: String) {
        val safe = json.replace(" ", " ").replace(" ", " ")
        runOnUiThread {
            if (!isDestroyed) web.evaluateJavascript("window.Bridge && window.Bridge.$function($safe)", null)
        }
    }

    private fun showTikTokPage(show: Boolean) {
        val page = tiktok?.view
        if (show && page != null) {
            page.bringToFront()
            back.visibility = View.VISIBLE
            back.bringToFront()
        } else {
            web.bringToFront()
            back.visibility = View.GONE
        }
    }

    private fun stopClients() {
        showTikTokPage(false)
        chat?.stop()
        chat = null
        tiktok?.let {
            root.removeView(it.view)
            it.stop()
        }
        tiktok = null
    }

    private fun status(state: String, text: String) =
        emit("onStatus", JSONObject().put("state", state).put("text", text).toString())

    inner class Bridge {
        @JavascriptInterface
        fun connectTikTok(username: String) {
            runOnUiThread {
                stopClients()
                val client = TikTokLiveClient(this@MainActivity, username, object : TikTokLiveClient.Listener {
                    override fun onHost(host: JSONObject) = emit("onHost", host.toString())
                    override fun onMessages(messages: JSONArray) = emit("onChat", messages.toString())
                    override fun onGift(gift: JSONObject) = emit("onGift", gift.toString())
                    override fun onLike(like: JSONObject) = emit("onLike", like.toString())
                    override fun onStatus(state: String, text: String) = status(state, text)
                })
                tiktok = client
                root.addView(client.view, 0)
                client.start()
            }
        }

        @JavascriptInterface
        fun searchSong(reqId: String, query: String) {
            songs.execute {
                val result = JSONObject().put("reqId", reqId)
                try {
                    result.put("song", SongSearch.find(query) ?: JSONObject.NULL)
                } catch (e: Exception) {
                    result.put("error", true)
                }
                emit("onSong", result.toString())
            }
        }

        @JavascriptInterface
        fun showTikTok() {
            runOnUiThread { showTikTokPage(true) }
        }

        @JavascriptInterface
        fun connect(url: String) {
            runOnUiThread {
                stopClients()
                chat = YouTubeChatClient(url, object : YouTubeChatClient.Listener {
                    override fun onHost(host: JSONObject) = emit("onHost", host.toString())
                    override fun onMessages(messages: JSONArray) = emit("onChat", messages.toString())
                    override fun onStatus(state: String, text: String) = status(state, text)
                    override fun onGift(gift: JSONObject) = emit("onGift", gift.toString())
                }).also { it.start() }
            }
        }

        @JavascriptInterface
        fun disconnect() {
            runOnUiThread { stopClients() }
        }

        @JavascriptInterface
        fun load(key: String): String =
            getSharedPreferences("game", Context.MODE_PRIVATE).getString(key, "") ?: ""

        @JavascriptInterface
        fun save(key: String, value: String) {
            getSharedPreferences("game", Context.MODE_PRIVATE).edit().putString(key, value).apply()
        }

        @JavascriptInterface
        fun clipboard(): String {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = cm.primaryClip ?: return ""
            if (clip.itemCount == 0) return ""
            return clip.getItemAt(0).coerceToText(this@MainActivity).toString()
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) immersive()
    }

    @Suppress("DEPRECATION")
    private fun immersive() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.insetsController?.let {
                it.hide(WindowInsets.Type.systemBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (back.visibility == View.VISIBLE) {
            showTikTokPage(false)
            return
        }
        // Cegah keluar tidak sengaja saat siaran.
        AlertDialog.Builder(this)
            .setMessage("Keluar dari Tebak Kata Live?")
            .setPositiveButton("Keluar") { _, _ -> finish() }
            .setNegativeButton("Batal", null)
            .show()
    }

    override fun onDestroy() {
        stopClients()
        songs.shutdownNow()
        web.destroy()
        super.onDestroy()
    }
}
