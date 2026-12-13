package com.tebakkata.live

import java.io.ByteArrayInputStream
import java.util.zip.GZIPInputStream

/** Decoder protobuf minimal untuk frame TikTok Webcast. Murni Kotlin/JVM. */
object TikTokProto {

    data class User(val id: String, val uniqueId: String, val nickname: String, val avatar: String)

    sealed class Event(val msgId: String) {
        class Chat(msgId: String, val user: User, val text: String) : Event(msgId)
        class Gift(
            msgId: String, val user: User, val giftId: Long, val name: String,
            val type: Int, val repeatCount: Int, val repeatEnd: Boolean
        ) : Event(msgId)
        class Like(msgId: String, val user: User, val count: Int) : Event(msgId)
    }

    private class Field(val number: Int, val value: Long, val bytes: ByteArray?)

    private fun fields(data: ByteArray): List<Field> {
        val out = ArrayList<Field>()
        var pos = 0
        fun varint(): Long {
            var result = 0L
            var shift = 0
            while (true) {
                require(pos < data.size && shift < 64) { "varint rusak" }
                val b = data[pos++].toInt()
                result = result or ((b and 0x7F).toLong() shl shift)
                if (b and 0x80 == 0) return result
                shift += 7
            }
        }
        while (pos < data.size) {
            val tag = varint()
            val number = (tag ushr 3).toInt()
            when ((tag and 7).toInt()) {
                0 -> out.add(Field(number, varint(), null))
                1 -> { require(pos + 8 <= data.size); pos += 8 }
                2 -> {
                    val length = varint().toInt()
                    require(length >= 0 && length <= data.size - pos) { "panjang rusak" }
                    out.add(Field(number, 0, data.copyOfRange(pos, pos + length)))
                    pos += length
                }
                5 -> { require(pos + 4 <= data.size); pos += 4 }
                else -> throw IllegalArgumentException("wire type tidak dikenal")
            }
        }
        return out
    }

    private fun List<Field>.bytes(n: Int): ByteArray? = lastOrNull { it.number == n && it.bytes != null }?.bytes
    private fun List<Field>.str(n: Int): String = bytes(n)?.toString(Charsets.UTF_8).orEmpty()
    private fun List<Field>.num(n: Int): Long = lastOrNull { it.number == n && it.bytes == null }?.value ?: 0L
    private fun List<Field>.msg(n: Int): List<Field> = bytes(n)?.let { fields(it) } ?: emptyList()

    private fun user(f: List<Field>): User {
        val id = f.num(1)
        return User(if (id == 0L) f.str(38) else id.toString(), f.str(38), f.str(3), f.msg(9).str(1))
    }

    private fun gunzip(data: ByteArray): ByteArray =
        if (data.size > 2 && data[0] == 0x1f.toByte() && data[1] == 0x8b.toByte()) {
            GZIPInputStream(ByteArrayInputStream(data)).use { it.readBytes() }
        } else data

    /**
     * [frame] dari WebSocket dibungkus PushFrame; dari HTTP (/webcast/im/fetch) tidak.
     * Frame rusak atau bukan pesan (heartbeat dll) menghasilkan daftar kosong.
     */
    fun decode(frame: ByteArray, fromSocket: Boolean): List<Event> = try {
        var body = frame
        if (fromSocket) {
            val push = fields(frame)
            body = if (push.str(7) == "msg") push.bytes(8) ?: ByteArray(0) else ByteArray(0)
        }
        fields(gunzip(body)).filter { it.number == 1 && it.bytes != null }.mapNotNull { event(it.bytes!!) }
    } catch (e: Exception) {
        emptyList()
    }

    private fun event(data: ByteArray): Event? = try {
        val base = fields(data)
        val payload = base.msg(2)
        var id = base.num(3)
        if (id == 0L) id = payload.msg(1).num(2)
        val msgId = if (id == 0L) "h" + data.contentHashCode() else id.toString()
        when (base.str(1)) {
            "WebcastChatMessage" ->
                Event.Chat(msgId, user(payload.msg(2)), payload.str(3))
            "WebcastGiftMessage" -> {
                val gift = payload.msg(15)
                Event.Gift(
                    msgId, user(payload.msg(7)), payload.num(2), gift.str(16), gift.num(11).toInt(),
                    payload.num(5).toInt(), payload.num(9) == 1L
                )
            }
            "WebcastLikeMessage" ->
                Event.Like(msgId, user(payload.msg(5)), payload.num(2).toInt())
            else -> null
        }
    } catch (e: Exception) {
        null
    }
}
