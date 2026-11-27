# Devin SWE-2.1 High 在 Agent Hub 中的配置与验证说明

**日期**: 2026-11-27  
**适用范围**: Agent Hub + Devin CLI ACP（`devin acp`）

---

## 一、结论

Devin CLI 支持 SWE-2.1 High，但在 ACP 配置模型时，`swe-2-1-high` **不是**一个可直接写入 `model` 配置项的独立选项。

ACP 把 SWE-2.1 拆成两个维度：

```text
model         = swe-2-1-medium
thought_level = high
```

当这两项组合生效时，实际推理元数据会记录为：

```text
generation_model = swe-2-1-high
```

因此，看到 `model=swe-2-1-medium` 并不代表模型被降级；必须同时检查 `thought_level` 或实际推理记录里的 `generation_model`。

---

## 二、核心概念

| 字段 | 含义 | 示例 |
|---|---|---|
| `model` | ACP 的 canonical 模型 ID；SWE-2.1 固定暴露为 `swe-2-1-medium` | `swe-2-1-medium` |
| `thought_level` | 思考强度，独立于模型 ID | `low` / `medium` / `high` / `xhigh` / `max` |
| `generation_model` | 每次实际推理生成时记录的完整模型档位 | `swe-2-1-high` |
| `sessions.model` | Devin CLI session 表中的 canonical/偏好模型，不是完整推理档位 | `swe-2-1-medium` |

关键判断标准：

```text
不要只看 model 或 sessions.model；
要看 thought_level，最终以 generation_model 为准。
```

---

## 三、为什么容易误判为“回落到 medium”

`devin models list` 会列出完整档位 ID，例如：

```text
swe-2-1-medium
swe-2-1
swe-2-1-low
swe-2-1-high
swe-2-1-xhigh
swe-2-1-max
```

但 ACP `session.configOptions` 中，`model` 选项对 SWE-2.1 只暴露：

```text
swe-2-1-medium   # 显示名通常为 SWE-2.1
```

同时会单独暴露：

```text
thought_level:
  low
  medium
  high
  xhigh
  max
```

所以通过 Agent Hub 的模型选择器直接寻找 `swe-2-1-high`，通常找不到。这不是 CLI 不支持 High，而是 ACP 把“模型”和“思考强度”拆开了。

---

## 四、正确设置方式

### 4.1 会话级设置

对某个 session，保持：

```text
model = swe-2-1-medium
```

然后设置：

```text
thought_level = high
```

Hub 已支持通用的非模型配置项写入：

```text
session.setConfigOption
  sessionId = <sessionId>
  configId  = thought_level
  value     = high
```

设置成功后，`session.configOptions` 应读回：

```text
model.currentValue         = swe-2-1-medium
thought_level.currentValue = high
```

### 4.2 持久化

Agent Hub 会把非模型配置写入：

```text
~/.config/agent-hub/session-config-preferences.json
```

示例：

```json
{
  "quartz-step": {
    "thought_level": "high"
  }
}
```

该偏好在 session resume / clone 后会重新应用。需要注意，当前实现是**会话级偏好**；其他房间成员或其他 session 不会自动继承同一个 `thought_level`，除非它们也单独设置，或后续增加后端级默认配置。

---

## 五、验证是否真的在用 High

### 5.1 最快验证：看实际推理记录

Devin CLI 的本地 session 数据库中，每条 assistant 推理记录带有：

```text
chat_message.metadata.generation_model
```

可以用下面的脚本检查某个 session 最近几条记录：

```bash
python3 - <<'PY'
import sqlite3, json, datetime

session_id = "quartz-step"  # 换成要检查的 session id
con = sqlite3.connect("file:/home/yan/.local/share/devin/cli/sessions.db?mode=ro", uri=True)
rows = con.execute(
    "select created_at, chat_message from message_nodes "
    "where session_id=? and chat_message like '%generation_model%' "
    "order by row_id desc limit 10",
    (session_id,),
).fetchall()

for ts, raw in rows:
    try:
        md = json.loads(raw).get("metadata") or {}
    except Exception:
        continue
    gm = md.get("generation_model")
    if gm:
        print(datetime.datetime.fromtimestamp(ts).strftime("%H:%M:%S"), gm)
PY
```

如果 High 生效，最新记录应类似：

```text
20:09:03 swe-2-1-high
```

### 5.2 不要使用的错误判据

以下现象都不能单独证明“没有启用 High”：

- `model.currentValue = swe-2-1-medium`
- `sessions.model = swe-2-1-medium`
- `~/.config/devin/config.json` 中 `agent.model = swe-2-1-medium`
- Hub 模型选择器里没有 `swe-2-1-high`

这些都只表示 canonical model 是 SWE-2.1；High 是 `thought_level` 维度。

---

## 六、相关配置文件的含义

| 文件 | 作用 | 注意事项 |
|---|---|---|
| `~/.config/agent-hub/session-config-preferences.json` | Agent Hub 保存的会话级非模型配置，如 `thought_level` | 判断 High 是否持久化时优先看这里 |
| `~/.config/agent-hub/model-preference.json` | Agent Hub 的后端级模型偏好 | 只负责 canonical model，不负责思考强度 |
| `~/.config/agent-hub/session-model-preferences.json` | Agent Hub 的会话级模型偏好 | 同样只负责 canonical model |
| `~/.config/devin/config.json` | Devin CLI 主配置 | `agent.model` 可能显示 medium，不代表 thought level |
| `~/.config/devin/acp-model.json` | 旧版兼容 fallback | 不应作为当前真实推理档位的唯一判断依据 |

Hub 的模型偏好优先级大致为：

```text
ACP live configOptions
> session 级模型偏好
> backend 级模型偏好
> ~/.config/devin/acp-model.json（旧版 fallback）
> ~/.config/devin/config.json
> 内建默认
```

`thought_level` 不走上述模型偏好链，而是作为独立的 session config 保存和同步。

---

## 七、本次实测结论摘要

2026-11-27 的实测结果：

1. Devin CLI `3000.15.14` 的 `devin models list` 中确实存在 `swe-2-1-high`。
2. ACP `model` 配置项中不存在 `swe-2-1-high`，只存在 canonical `swe-2-1-medium`。
3. ACP 同时暴露 `thought_level`，选项为 `low / medium / high / xhigh / max`。
4. 将当前会话设置为：

   ```text
   model = swe-2-1-medium
   thought_level = high
   ```

   后，后续推理记录变为：

   ```text
   generation_model = swe-2-1-high
   ```

5. 因此，High 是可用的；之前看似“回落 medium”的现象，本质是只看到了 canonical model，未同时查看 `thought_level` / `generation_model`。

---

## 八、排查口诀

```text
模型看 medium，强度看 thought_level；
真假档位不看配置名，最终只看 generation_model。
```
