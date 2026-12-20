# 本地 OpenAI 兼容 API 端口

DSH Go Lite 在应用内带一个小的 HTTP 服务，让同一台手机上的其他应用（或通过 `adb forward` 连过来的电脑）可以调用内置的本地 Qwen。它**只调用内置 Qwen3.5-0.8B**，不会转发到任何外部服务。

- 实现：`app/src/main/java/com/dshgo/lite/ApiServer.java` + `MainActivity` 的 JNI 桥（`runApiGeneration`）。
- 依赖：Android 自带 `org.json` 与 JDK 网络类，无第三方库。
- 默认状态：**停止**。需要在应用里手动启动；启动后默认只监听 `127.0.0.1`，`INTERNET` 权限仅用于绑定这个本地端口。
- 默认端口：**8787**（可在设置界面改为 1024–65535 的任意端口；已被占用时启动会报失败）。
- 模型名：`qwen3.5-0.8b`。

> 这是给本机 / 可信局域网用的无认证 HTTP 端口：**没有 TLS，不校验 API Key**。不要把局域网访问开到不可信网络。

## 1. 启动

1. 打开 DSH Go Lite，等顶部显示“本机运行 · Qwen3.5-0.8B”。
2. 点顶栏 `API` 药丸，打开「本地 API 端口」。
3. 如需要可修改端口；点「启动端口」。状态变为“运行中”后即可连接。
4. 手机内其他应用直接用 `http://127.0.0.1:<端口>/v1`；在电脑上调用，先执行：

   ```powershell
   adb forward tcp:8787 tcp:8787
   ```

   然后电脑上的 `http://127.0.0.1:8787/v1` 即转发到手机。
5. 需要让同一 Wi-Fi 的其他设备访问时：先停止端口，打开「允许局域网访问」（绑定 `0.0.0.0`），再启动。用手机 IP + 端口访问。仅在可信网络开启。
6. 修改「解除限制」开关时，运行中的端口会自动重启并采用新的提示词模式。端口设置与自动启动状态会记住：下次打开应用且模型开始载入时会自动尝试启动端口（模型未就绪期间请求返回 503）。

**生命周期**：端口只在应用进程存活时工作。Android 可能暂停后台 WebView 或回收进程；需要稳定使用时把应用留在前台。没有实现前台常驻服务、开机自启或端口持久化守护。

## 2. 认证

- 不校验 `Authorization`。无论是否带 `Authorization: Bearer ...`、Key 是什么，均接受（为了兼容 OpenAI SDK 必填的 `api_key`，可以随便填一个非空值，例如 `local`）。
- 不要将端口暴露到公网。局域网模式下同网段任何能访问该端口的程序都能调用本地模型。

## 3. 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/`、`/health` | 健康检查。`ready` 表示本地引擎是否就绪；`unrestricted` 为当前提示词模式 |
| GET | `/v1/models` | 模型列表（只有内置的 `qwen3.5-0.8b`） |
| GET | `/v1/models/qwen3.5-0.8b` | 模型对象；其他 id 返回 404 `model_not_found` |
| POST | `/v1/chat/completions` | OpenAI Chat Completions 兼容；支持普通 JSON 与 SSE 流式 |
| POST | `/chat/completions` | 同一处理器的别名（不带 `/v1`） |
| OPTIONS | 任意已注册路径 | CORS 预检，返回 204 |

其他路径返回 404；对未知路径用不支持的 HTTP 方法返回 405。

### `GET /health` 示例

```json
{"status":"ok","service":"dsh-go-lite-local-api","model":"qwen3.5-0.8b","ready":true,"unrestricted":false,"version":"1.3.0"}
```

模型还在载入时 `ready` 为 `false`，但 `/health` 仍返回 200（方便轮询）；聊天接口返回 503。

## 4. `POST /v1/chat/completions`

### 请求字段

| 字段 | 说明 |
| --- | --- |
| `model` | 推荐填 `qwen3.5-0.8b`；其他非空名称也会被接受并原样回显（**不会切换模型**；始终是内置 Qwen） |
| `messages` | 必填、非空数组。`role` 支持 `system` / `developer` / `user` / `assistant`；`content` 可为字符串或 OpenAI 的内容分段数组（抽取 `text` 字段）。`system`/`developer` 合并为系统提示；`user`/`assistant` 进入对话历史。其他 role 返回 400 `unsupported_role` |
| `stream` | 默认 `false`。`true` 时返回 `text/event-stream` SSE |
| `max_tokens` | 默认 256，范围 1–512；也可用 `max_completion_tokens`（后者优先） |
| `temperature` | 默认 0.7，范围 0.01–1.5 |
| `top_p` | 默认 0.9，范围 0.05–1.0 |
| `top_k` | 默认 32，范围 1–100 |
| `repeat_penalty` | 默认 1.15，范围 1.0–1.4 |
| `unrestricted` | 可选布尔值。对本次请求临时开启/关闭「解除限制」提示词，覆盖应用里的全局开关；也可用请求头 `X-DSHGO-Unrestricted: 1` / `0`（body 字段优先于请求头） |

不支持的字段会被忽略：`tools` / 函数调用、`response_format`、`logprobs`、`stop`、`n`、`presence_penalty`、`frequency_penalty`、多模态图片/音频输入等均**未实现**。不提供 `/v1/embeddings`、`/v1/responses`、`/v1/images/...`。响应始终是一条 `choices[0]`。

### 普通响应（`stream:false`）

```json
{
  "id": "chatcmpl-…",
  "object": "chat.completion",
  "created": 1760000000,
  "model": "qwen3.5-0.8b",
  "choices": [
    { "index": 0, "message": { "role": "assistant", "content": "你好！…" }, "finish_reason": "stop" }
  ],
  "usage": { "prompt_tokens": 38, "completion_tokens": 24, "total_tokens": 62 }
}
```

- `finish_reason`：`stop`、`length`（达到 `max_tokens` 或模型结束），错误时 HTTP 错误响应。
- `usage.prompt_tokens = native promptTokens + cachedTokens`，`completion_tokens = generatedTokens`，来自原生统计；错误响应无 usage。
- 请求的 `model` 名称会回显到响应里；`/v1/models` 始终只列出 `qwen3.5-0.8b`。

### 流式响应（`stream:true`）

返回 `Content-Type: text/event-stream; charset=utf-8`，由 `data: {...}\n\n` 事件组成：

每个生成 token 都会立即写一条 `delta.content` 事件并 `flush()`（不是等整段生成完再一次性返回）；`Cache-Control: no-cache`、`X-Accel-Buffering: no` 已带上。请求没带 `system` 时，服务器会使用简短回复的默认系统提示（1–3 句，除非用户要求展开）；自带 `system` 时由客户端自行控制文风。

1. 首个 chunk：`delta: {"role":"assistant"}`；
2. 之后每个 token 一个 chunk：`delta: {"content":"…"}`；
3. 最后 chunk：`delta: {}`、`finish_reason: "stop"|"length"`，并带 `usage`（非标准但常见客户端可忽略）；
4. `data: [DONE]\n\n` 结束，连接关闭（没有 Content-Length，靠关闭定界）。

如果生成中途出错（例如上下文超限/引擎错误），SSE 会发出 `data: {"error":{...}}\n\n` 然后 `data: [DONE]`；HTTP 状态在开始流之后不能再改，仍为 200。开始流之前的错误（如 `model_not_ready`）则是普通 JSON 错误响应。

### 错误格式

```json
{"error":{"message":"…","type":"invalid_request_error","param":null,"code":"missing_messages"}}
```

| HTTP | `code` | 场景 |
| --- | --- | --- |
| 400 | `invalid_json` | 请求体不是合法 JSON 对象 |
| 400 | `missing_messages` | `messages` 缺失、为空或没有 user/assistant 内容 |
| 400 | `unsupported_role` | role 不是 system/developer/user/assistant |
| 400 | `bad_request_line` / `bad_headers` / `bad_content_length` | HTTP 请求格式问题 |
| 400 | `context_length_exceeded` | 原生引擎返回上下文超限（本 API 不会自动裁剪历史；见下） |
| 404 | `not_found` / `model_not_found` | 未知路径 / 未知模型 id（仅 `/v1/models/{id}`） |
| 405 | `method_not_allowed` | 未知路径使用非 POST 方法 |
| 413 | `payload_too_large` | 请求体超过 4 MiB |
| 500 | `generation_error` / `native` / `timeout` / `bad_request` | 生成失败、原生异常、等待超时或提示词构建失败 |
| 503 | `model_not_ready` | 模型仍在展开/载入，稍后重试 |
| 503 | `engine_unavailable` | 引擎尚未可用 |

SSE 中途的错误事件里 `code` 可能是 `context` / `engine` / `timeout`，`type` 为 `server_error`。

### 上下文与队列（重要）

- 本 API 对 `messages` **不做自动裁剪**。`PromptBuilder` 会把单条内容截到 2000 字符，但整段历史仍然会进入 prompt；若 prompt + `max_tokens` 超过上下文（默认 2048，设置里可切 1024），原生引擎会返回上下文错误 → HTTP 400 `context_length_exceeded`。客户端应保持历史简短，尤其 0.8B 模型在 2048 上下文下实际可用范围不大。
- 请求体支持 `Content-Length`，也支持 `Transfer-Encoding: chunked`；上限 4 MiB。`Content-Type` 不强制，但请发送 UTF-8 JSON。
- 应用 UI 自己的聊天会自动按字符预算裁剪；只有直接调 API 时才由调用方负责。
- **串行队列**：API 与手机界面共享同一个 llama.cpp 引擎线程。并发请求会排队，不会并行加速；界面聊天进行中时，API 请求会等待当前生成结束。请求处理线程各自等待结果，连接超时/断开可取消等待并让原生生成尽快停止。
- 非流式请求最长等待 600 秒；SSE 的 token 由引擎线程写入，连接断开时取消生成。持续不读的慢客户端可能造成写入阻塞（本机工具一般无此问题）。
- `model` 不参与模型选择；`tools` 等字段不会报错但会被忽略。

### curl 示例

```bash
# 非流式
curl http://127.0.0.1:8787/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer local" \
  -d '{"model":"qwen3.5-0.8b","messages":[{"role":"user","content":"你好，请用三句话介绍你自己。"}],"max_tokens":128}'

# 流式（SSE）
curl -N http://127.0.0.1:8787/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"qwen3.5-0.8b","messages":[{"role":"user","content":"写一首关于夏天傍晚的短诗。"}],"stream":true,"max_tokens":128}'

# 健康检查 / 模型列表
curl http://127.0.0.1:8787/health
curl http://127.0.0.1:8787/v1/models
```

### Python（openai 官方 SDK 风格）

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:8787/v1", api_key="local")
stream = client.chat.completions.create(
    model="qwen3.5-0.8b",
    messages=[{"role": "user", "content": "用一句话解释什么是离线大模型。"}],
    max_tokens=128,
    stream=True,
)
for chunk in stream:
    delta = chunk.choices[0].delta
    if delta.content:
        print(delta.content, end="", flush=True)
print()
```

官方 SDK 可能发送一些本服务不认识的字段，例如 `stream_options` / `store`；本服务会忽略。SDK 的模型自动列举并不保证可用；直接指定 `qwen3.5-0.8b` 最稳。

## 5. 与 UI 的语义关系

- **同一模型、同一引擎、同一把“解除限制”开关**。API 不读取酒馆角色卡；它是原始聊天补全接口。若想让 API 也带角色设定，请自己在 `system` / 历史消息里传入。
- 关闭“解除限制”时，没有 `system` 的请求使用默认提示词：
  `You are a helpful assistant running locally on the user's phone. Reply in the user's language. Be direct and accurate; say when you are unsure.`
- 开启“解除限制”时，系统提示最前面会追加一段“直接回应、不加说教/拒绝模板”的指令；它只影响提示词，不改权重。全局开关由应用 UI 管理；单个请求也可以用 `X-DSHGO-Unrestricted: 1` / `0` 请求头或 body 里的 `unrestricted` 布尔值临时覆盖（例如全局关闭时只给某次请求开启）。API 的解除限制没有界面里的拒答自动重试，只有提示词层面。
- CORS 允许 `*`，方便本机网页客户端；不提供鉴权。

## 6. 验证范围

`ApiServer` 的协议行为在桌面 JVM 上用假 Generator 做了 36 项测试（见 `docs/VERIFICATION.md` 与 `docs/test-results/api-server-desktop-test.txt`），包括流式、非流式、错误码、CORS、chunked 请求、`X-DSHGO-Unrestricted` 请求头与 `unrestricted` 字段覆盖等。

**尚未在 Android 真机/模拟器上验证**：`MainActivity` 的 `startApi` / `stopApi`、真实 JNI 生成与 `ApiServer` 的端到端联调、Android 的端口绑定与后台行为。Apk 中已包含相关代码并通过编译；实际使用前请在真机上先验证。
