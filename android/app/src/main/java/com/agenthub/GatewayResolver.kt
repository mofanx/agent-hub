package com.agenthub

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject

/**
 * 网关解析：用户只填 wss 根地址 + Gateway Token，后端 /resolve 按 token 反查 hubId，
 * 客户端自动补出 /hub/<hubId> 连接路径。token 全程走 X-Public-Token Header，不进 URL/日志。
 * 结果按 (address, publicToken) 缓存，避免每次重连都做一次 HTTP；失败短 TTL 负缓存，避免
 * 网关不可达时每次切换/重连都重复阻塞请求。
 */
object GatewayResolver {
    private const val NEGATIVE_TTL_MS = 15_000L
    private class Entry(val url: String?, val expiresAt: Long)

    private val client = OkHttpClient.Builder()
        .connectTimeout(3, TimeUnit.SECONDS)
        .readTimeout(4, TimeUnit.SECONDS)
        .callTimeout(5, TimeUnit.SECONDS)
        .retryOnConnectionFailure(false)
        .build()
    private val cache = ConcurrentHashMap<String, Entry>()

    fun clear(address: String, publicToken: String) {
        cache.remove(key(address, publicToken))
    }

    suspend fun resolve(address: String, publicToken: String): String? {
        if (address.contains("/hub/")) return address
        val k = key(address, publicToken)
        cache[k]?.let { entry ->
            if (entry.expiresAt > System.currentTimeMillis()) return entry.url
            cache.remove(k, entry)
        }
        val httpBase = address.replace(Regex("^wss:"), "https:").replace(Regex("^ws:"), "http:")
            .trimEnd('/')
        val req = try {
            Request.Builder()
                .url("$httpBase/resolve")
                .header("X-Public-Token", publicToken)
                .get()
                .build()
        } catch (_: Exception) {
            return fail(k)
        }
        return try {
            withContext(Dispatchers.IO) {
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        fail(k)
                    } else {
                        val body = resp.body?.string()
                        val url = body?.let {
                            try {
                                JSONObject(it).optString("publicUrl")
                            } catch (_: Exception) {
                                null
                            }
                        }
                        if (url == null || url.isBlank()) {
                            fail(k)
                        } else {
                            // 保留用户填的 wss 根地址形态（resolve 返回的可能带默认 scheme）
                            val resolved = url.replace(Regex("^wss?://"), if (address.startsWith("wss:")) "wss://" else "ws://")
                            cache[k] = Entry(resolved, Long.MAX_VALUE)
                            resolved
                        }
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            fail(k)
        }
    }

    private fun fail(k: String): String? {
        cache[k] = Entry(null, System.currentTimeMillis() + NEGATIVE_TTL_MS)
        return null
    }

    private fun key(address: String, publicToken: String) = "$address|$publicToken"
}
