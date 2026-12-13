package com.tebakkata.live

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Cari cover + cuplikan 30 detik lewat iTunes Search API (gratis, tanpa API key). */
object SongSearch {

    /** null = tidak ketemu; melempar exception kalau jaringan gagal. */
    fun find(query: String): JSONObject? {
        val term = URLEncoder.encode(query.replace(" - ", " ").take(80), "UTF-8")
        val conn = URL("https://itunes.apple.com/search?media=music&entity=song&limit=5&country=ID&term=$term")
            .openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 8000
            conn.readTimeout = 8000
            val text = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            return pick(JSONObject(text))
        } finally {
            conn.disconnect()
        }
    }

    fun pick(response: JSONObject): JSONObject? {
        val results = response.optJSONArray("results") ?: return null
        for (i in 0 until results.length()) {
            val item = results.optJSONObject(i) ?: continue
            val preview = item.optString("previewUrl")
            if (!preview.startsWith("https://")) continue
            return JSONObject()
                .put("title", item.optString("trackName"))
                .put("artist", item.optString("artistName"))
                .put("art", item.optString("artworkUrl100").replace("100x100bb", "300x300bb"))
                .put("preview", preview)
        }
        return null
    }
}
