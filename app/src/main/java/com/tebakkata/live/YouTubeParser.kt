package com.tebakkata.live

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Parsing halaman & respons InnerTube YouTube. Murni org.json, tanpa API Android lain. */
object YouTubeParser {

    private val ID = "[A-Za-z0-9_-]{11}"

    fun videoId(input: String): String? {
        val text = input.trim()
        if (Regex("^$ID$").matches(text)) return text
        val patterns = listOf(
            "youtu\\.be/($ID)",
            "youtube\\.com/(?:live|shorts|embed)/($ID)",
            "youtube\\.com/watch\\?(?:[^#\\s]*&)?v=($ID)",
            "youtube\\.com/live_chat\\?(?:[^#\\s]*&)?v=($ID)"
        )
        for (p in patterns) {
            Regex(p).find(text)?.let { return it.groupValues[1] }
        }
        return null
    }

    /** Ambil objek JSON yang di-assign ke variabel [name] di dalam HTML. */
    fun embeddedJson(html: String, name: String): JSONObject? {
        val match = Regex("(?:var\\s+$name|window\\[\"$name\"\\]|$name)\\s*=\\s*\\{").find(html)
            ?: return null
        return try {
            JSONTokener(html.substring(match.range.last)).nextValue() as? JSONObject
        } catch (e: Exception) {
            null
        }
    }

    fun configValue(html: String, key: String): String? =
        Regex("\"$key\"\\s*:\\s*\"([^\"]+)\"").find(html)?.groupValues?.get(1)

    /** Cari semua objek dengan nama [key] di mana pun posisinya (tahan perubahan struktur). */
    fun findFirst(node: Any?, key: String): JSONObject? {
        if (node is JSONObject) {
            node.optJSONObject(key)?.let { return it }
            val keys = node.keys()
            while (keys.hasNext()) findFirst(node.opt(keys.next().toString()), key)?.let { return it }
        } else if (node is JSONArray) {
            for (i in 0 until node.length()) findFirst(node.opt(i), key)?.let { return it }
        }
        return null
    }

    private fun continuationOf(list: JSONArray?): String? {
        if (list == null) return null
        for (i in 0 until list.length()) {
            val item = list.optJSONObject(i) ?: continue
            val keys = item.keys()
            while (keys.hasNext()) {
                val token = item.optJSONObject(keys.next().toString())?.optString("continuation").orEmpty()
                if (token.isNotEmpty()) return token
            }
        }
        return null
    }

    /** Token awal. Diutamakan "Live chat" (semua pesan), bukan "Top chat" yang tersaring. */
    fun initialContinuation(data: JSONObject): String? {
        val chat = findFirst(data, "liveChatRenderer") ?: return null
        val items = findFirst(chat.optJSONObject("header"), "sortFilterSubMenuRenderer")
            ?.optJSONArray("subMenuItems")
        if (items != null && items.length() > 1) {
            val all = items.optJSONObject(items.length() - 1)
                ?.optJSONObject("continuation")
                ?.optJSONObject("reloadContinuationData")
                ?.optString("continuation").orEmpty()
            if (all.isNotEmpty()) return all
        }
        return continuationOf(chat.optJSONArray("continuations"))
    }

    fun isReplay(data: JSONObject): Boolean =
        findFirst(data, "liveChatRenderer")?.optBoolean("isReplay") == true

    private fun text(node: JSONObject?): String {
        if (node == null) return ""
        val simple = node.optString("simpleText")
        if (simple.isNotEmpty()) return simple
        val runs = node.optJSONArray("runs") ?: return ""
        val out = StringBuilder()
        for (i in 0 until runs.length()) {
            val run = runs.optJSONObject(i) ?: continue
            // Emoji ditandai '*' supaya pesan beremoji tidak dianggap tebakan huruf murni.
            if (run.has("emoji")) out.append('*') else out.append(run.optString("text"))
        }
        return out.toString()
    }

    private fun thumbnail(node: JSONObject?): String {
        val list = node?.optJSONArray("thumbnails") ?: return ""
        if (list.length() == 0) return ""
        val url = list.optJSONObject(list.length() - 1)?.optString("url").orEmpty()
        return if (url.startsWith("//")) "https:$url" else url
    }

    /** Nama & foto profil channel pemilik live. */
    fun host(data: JSONObject?, player: JSONObject?): JSONObject {
        val owner = findFirst(data, "videoOwnerRenderer")
        var name = text(owner?.optJSONObject("title"))
        if (name.isEmpty()) name = player?.optJSONObject("videoDetails")?.optString("author").orEmpty()
        var id = owner?.optJSONObject("navigationEndpoint")
            ?.optJSONObject("browseEndpoint")?.optString("browseId").orEmpty()
        if (id.isEmpty()) id = player?.optJSONObject("videoDetails")?.optString("channelId").orEmpty()
        return JSONObject()
            .put("id", id)
            .put("name", name.ifEmpty { "Host" })
            .put("avatar", thumbnail(owner?.optJSONObject("thumbnail")))
    }

    class Batch(val messages: JSONArray, val continuation: String?)

    private fun paidGift(node: JSONObject, label: String): JSONObject =
        JSONObject()
            .put("msgId", "gift:" + node.optString("id"))
            .put("id", node.optString("authorExternalChannelId"))
            .put("name", text(node.optJSONObject("authorName")))
            .put("avatar", thumbnail(node.optJSONObject("authorPhoto")))
            .put("gift", label)

    private fun giftOf(node: JSONObject): JSONObject? {
        val name = node.optJSONObject("authorName")?.optString("content").orEmpty().trim()
        if (name.isEmpty()) return null
        val sources = node.optJSONObject("authorAvatar")?.optJSONObject("avatarViewModel")
            ?.optJSONObject("image")?.optJSONArray("sources")
        var avatar = ""
        if (sources != null && sources.length() > 0) {
            avatar = sources.optJSONObject(sources.length() - 1)?.optString("url").orEmpty()
            if (avatar.startsWith("//")) avatar = "https:$avatar"
        }
        val label = node.optJSONObject("text")?.optString("content").orEmpty()
            .replace(Regex("^(sent|mengirim)\\s+", RegexOption.IGNORE_CASE), "").trim()
        return JSONObject()
            .put("msgId", "gift:" + node.optString("id"))
            .put("id", "")
            .put("name", name)
            .put("avatar", avatar)
            .put("gift", label.ifEmpty { "Gift" })
    }

    fun batch(response: JSONObject): Batch {
        val live = response.optJSONObject("continuationContents")
            ?.optJSONObject("liveChatContinuation")
            ?: return Batch(JSONArray(), null)
        val messages = JSONArray()
        val actions = live.optJSONArray("actions") ?: JSONArray()
        for (i in 0 until actions.length()) {
            val item = actions.optJSONObject(i)
                ?.optJSONObject("addChatItemAction")
                ?.optJSONObject("item") ?: continue
            // YouTube Gift (Kristal/Jewels): tidak menyertakan ID channel pengirim.
            item.optJSONObject("giftMessageViewModel")?.let { gift -> giftOf(gift)?.let { messages.put(it) } }
            item.optJSONObject("liveChatPaidStickerRenderer")?.let { messages.put(paidGift(it, "Super Sticker")) }
            item.optJSONObject("liveChatPaidMessageRenderer")?.let { messages.put(paidGift(it, "Super Chat")) }

            val msg = item.optJSONObject("liveChatTextMessageRenderer")
                ?: item.optJSONObject("liveChatPaidMessageRenderer")
                ?: continue
            val author = msg.optString("authorExternalChannelId")
            val body = text(msg.optJSONObject("message"))
            if (author.isEmpty() || body.isEmpty()) continue
            messages.put(
                JSONObject()
                    .put("msgId", msg.optString("id"))
                    .put("id", author)
                    .put("name", text(msg.optJSONObject("authorName")))
                    .put("avatar", thumbnail(msg.optJSONObject("authorPhoto")))
                    .put("text", body)
            )
        }
        return Batch(messages, continuationOf(live.optJSONArray("continuations")))
    }
}
