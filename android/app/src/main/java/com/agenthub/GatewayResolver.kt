package com.agenthub

import java.util.concurrent.ConcurrentHashMap
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject

/**
 * 网关解析：用户只填 wss 根地址 + Gateway Token，后端 /resolve 按 token 反查 hubId，
 * 客户端自动补出 /hub/<hubId> 连接路径。token 全程走 X-Public-Token Header，不进 URL/日志。
 * 结果按 (address, publicToken) 缓存，避免每次重连都做一次 HTTP。
 */
object GatewayResolver {
    private val client = OkHttpClient()
    private val cache = ConcurrentHashMap<String, String>()

    fun clear(address: String, publicToken: String) {
        cache.remove(key(address, publicToken))
    }

    fun resolve(address: String, publicToken: String): String? {
        if (address.contains("/hub/")) return address
        val k = key(address, publicToken)
        cache[k]?.let { return it }
        val httpBase = address.replace(Regex("^wss:"), "https:").replace(Regex("^ws:"), "http:")
            .trimEnd('/')
        val req = try {
            Request.Builder()
                .url("$httpBase/resolve")
                .header("X-Public-Token", publicToken)
                .get()
                .build()
        } catch (_: Exception) {
            return null
        }
        return try {
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val body = resp.body?.string() ?: return null
                val url = JSONObject(body).optString("publicUrl")
                if (url.isBlank()) return null
                // 保留用户填的 wss 根地址形态（resolve 返回的可能带默认 scheme）
                val resolved = url.replace(Regex("^ws:"), if (address.startsWith("wss:")) "wss:" else "ws:")
                cache[k] = resolved
                resolved
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun key(address: String, publicToken: String) = "$address|$publicToken"
}
