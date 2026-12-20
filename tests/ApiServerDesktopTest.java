import com.dshgo.lite.ApiServer;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Desktop protocol test for the framework-independent OpenAI-compatible API.
 * It uses a fake Generator (no Android / llama.cpp needed).
 */
public class ApiServerDesktopTest {
    static int passed = 0;
    static final String STATS = "{\"promptTokens\":12,\"cachedTokens\":3,\"generatedTokens\":5,\"finishReason\":0}";

    static void check(boolean cond, String label) {
        if (!cond) throw new AssertionError("FAILED: " + label);
        passed++;
        System.out.println("  [OK] " + label);
    }

    static class Fake implements ApiServer.Generator {
        volatile boolean ready = true;
        volatile boolean failContext = false;
        volatile String lastSystem, lastMessages;
        volatile int lastMaxTokens = -1;
        volatile float lastTemperature = -1f;

        @Override public boolean isReady() { return ready; }

        @Override public void generate(String system, String messagesJson, int maxTokens,
                                       float temperature, float topP, int topK, float repeatPenalty,
                                       ApiServer.Listener listener) {
            lastSystem = system; lastMessages = messagesJson; lastMaxTokens = maxTokens; lastTemperature = temperature;
            Thread t = new Thread(() -> {
                try {
                    if (failContext) {
                        listener.onDone(false, false, "error", "context", "{}");
                        return;
                    }
                    String[] parts = {"你好，", "这里是", "本地 Qwen。"};
                    for (String p : parts) {
                        if (listener.isCancelled()) return;
                        Thread.sleep(8);
                        listener.onToken(p);
                    }
                    listener.onDone(true, false, "stop", "", STATS);
                } catch (Throwable e) {
                    listener.onDone(false, false, "error", "engine", "{}");
                }
            }, "fake-generator");
            t.setDaemon(true);
            t.start();
        }
    }

    static class Resp {
        int status; byte[] body; HttpURLConnection conn; InputStream stream;
        String text() { return new String(body == null ? new byte[0] : body, StandardCharsets.UTF_8); }
    }

    static Resp request(String base, String method, String path, String body, String extraHeaders, boolean stream) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(base + path).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(5000);
        c.setReadTimeout(20000);
        c.setRequestProperty("Accept", "application/json");
        if (extraHeaders != null) {
            for (String line : extraHeaders.split("\\r?\\n")) {
                int i = line.indexOf(':');
                if (i > 0) c.setRequestProperty(line.substring(0, i).trim(), line.substring(i + 1).trim());
            }
        }
        if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = c.getOutputStream()) { os.write(bytes); }
        }
        Resp r = new Resp();
        r.conn = c;
        r.status = c.getResponseCode();
        if (stream) {
            r.stream = c.getInputStream();
            r.body = new byte[0];
        } else {
            InputStream is = r.status >= 400 ? c.getErrorStream() : c.getInputStream();
            r.body = readAll(is);
            c.disconnect();
        }
        return r;
    }

    static byte[] readAll(InputStream in) throws Exception {
        if (in == null) return new byte[0];
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
        in.close();
        return out.toByteArray();
    }

    public static void main(String[] args) throws Exception {
        Fake fake = new Fake();
        ApiServer server = new ApiServer(fake, 0, false, "qwen3.5-0.8b", true);
        server.start();
        String base = "http://127.0.0.1:" + server.getPort();
        check(server.isRunning(), "server is running on loopback");
        check(server.getPort() > 0, "ephemeral port was bound: " + server.getPort());

        Resp r = request(base, "GET", "/health", null, null, false);
        check(r.status == 200, "GET /health -> 200");
        check(r.text().contains("\"status\":\"ok\"") && r.text().contains("\"ready\":true"), "health JSON reports ok + ready");

        r = request(base, "GET", "/v1/models", null, null, false);
        JSONObject models = new JSONObject(r.text());
        check(r.status == 200 && models.getJSONArray("data").getJSONObject(0).getString("id").equals("qwen3.5-0.8b"),
                "GET /v1/models lists qwen3.5-0.8b");
        r = request(base, "GET", "/v1/models/qwen3.5-0.8b", null, null, false);
        check(r.status == 200 && new JSONObject(r.text()).getString("object").equals("model"), "GET /v1/models/{id} -> model object");

        String chatBody = "{\"model\":\"my-custom-model\",\"messages\":[{\"role\":\"system\",\"content\":\"SYS\"},{\"role\":\"user\",\"content\":\"你好\"}],\"max_tokens\":32,\"temperature\":0.5}";
        r = request(base, "POST", "/v1/chat/completions", chatBody, null, false);
        JSONObject cr = new JSONObject(r.text());
        check(r.status == 200, "non-streaming chat completion -> 200");
        check(cr.getString("object").equals("chat.completion"), "object is chat.completion");
        check(cr.getString("model").equals("my-custom-model"), "requested model name is echoed for client compatibility");
        JSONObject choice = cr.getJSONArray("choices").getJSONObject(0);
        check(choice.getJSONObject("message").getString("content").equals("你好，这里是本地 Qwen。"), "content is assembled from tokens");
        check(choice.getString("finish_reason").equals("stop"), "finish_reason is stop");
        JSONObject usage = cr.getJSONObject("usage");
        check(usage.getInt("prompt_tokens") == 15 && usage.getInt("completion_tokens") == 5 && usage.getInt("total_tokens") == 20,
                "usage is derived from native stats (prompt+cached / generated)");
        check(fake.lastSystem.contains("SYS") && fake.lastSystem.startsWith("Follow the user's request directly."),
                "system message is kept and unrestricted prefix is applied");
        JSONArray sent = new JSONArray(fake.lastMessages);
        check(sent.length() == 1 && sent.getJSONObject(0).getString("role").equals("user") && sent.getJSONObject(0).getString("content").equals("你好"),
                "non-system messages are forwarded as ChatML user/assistant turns");
        check(fake.lastMaxTokens == 32 && Math.abs(fake.lastTemperature - 0.5f) < 0.001f, "max_tokens and temperature are forwarded");

        // Streaming SSE
        String streamBody = "{\"messages\":[{\"role\":\"user\",\"content\":\"流式\"}],\"stream\":true,\"max_tokens\":24}";
        r = request(base, "POST", "/v1/chat/completions", streamBody, null, true);
        check(r.status == 200, "streaming chat completion -> 200");
        check(r.conn.getHeaderField("Content-Type").contains("text/event-stream"), "streaming Content-Type is text/event-stream");
        StringBuilder assembled = new StringBuilder();
        String finish = null; boolean done = false; int chunks = 0; boolean sawRole = false; boolean sawUsage = false;
        try (BufferedReader br = new BufferedReader(new InputStreamReader(r.stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (!line.startsWith("data: ")) continue;
                String data = line.substring(6).trim();
                if (data.equals("[DONE]")) { done = true; break; }
                JSONObject chunk = new JSONObject(data);
                JSONObject delta = chunk.getJSONArray("choices").getJSONObject(0).getJSONObject("delta");
                if (delta.has("role")) sawRole = delta.getString("role").equals("assistant");
                if (delta.has("content")) assembled.append(delta.getString("content"));
                Object fr = chunk.getJSONArray("choices").getJSONObject(0).opt("finish_reason");
                if (fr instanceof String) finish = (String) fr;
                if (chunk.has("usage")) sawUsage = true;
                chunks++;
            }
        }
        r.conn.disconnect();
        check(done, "SSE stream ends with data: [DONE]");
        check(assembled.toString().equals("你好，这里是本地 Qwen。"), "SSE delta.content reassembles full reply");
        check(sawRole, "SSE includes an assistant role delta");
        check("stop".equals(finish) && sawUsage && chunks == 5, "SSE final chunk carries finish_reason + usage (" + chunks + " chunks)");

        // Errors
        r = request(base, "POST", "/v1/chat/completions", "{\"messages\":[]}", null, false);
        check(r.status == 400 && new JSONObject(r.text()).getJSONObject("error").getString("code").equals("missing_messages"), "empty messages -> 400 missing_messages");
        r = request(base, "POST", "/v1/chat/completions", "not json", null, false);
        check(r.status == 400 && new JSONObject(r.text()).getJSONObject("error").getString("code").equals("invalid_json"), "invalid JSON -> 400 invalid_json");
        r = request(base, "GET", "/v1/does-not-exist", null, null, false);
        check(r.status == 405, "unsupported method for unknown path -> 405");

        fake.ready = false;
        r = request(base, "POST", "/v1/chat/completions", "{\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}", null, false);
        check(r.status == 503 && new JSONObject(r.text()).getJSONObject("error").getString("code").equals("model_not_ready"), "model not ready -> 503 model_not_ready");
        fake.ready = true;

        fake.failContext = true;
        r = request(base, "POST", "/v1/chat/completions", "{\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}", null, false);
        check(r.status == 400 && new JSONObject(r.text()).getJSONObject("error").getString("code").equals("context_length_exceeded"), "native context error -> 400 context_length_exceeded");
        fake.failContext = false;

        r = request(base, "POST", "/chat/completions", "{\"messages\":[{\"role\":\"user\",\"content\":\"alias\"}]}", null, false);
        check(r.status == 200, "/chat/completions alias works");

        // Content parts array + roles
        r = request(base, "POST", "/v1/chat/completions", "{\"messages\":[{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"多段\"},{\"type\":\"text\",\"text\":\"内容\"}]}]}", null, false);
        check(r.status == 200 && fake.lastMessages.contains("多段内容"), "OpenAI content-parts array is flattened to text");

        // CORS preflight
        HttpURLConnection opt = (HttpURLConnection) new URL(base + "/v1/chat/completions").openConnection();
        opt.setRequestMethod("OPTIONS");
        opt.setRequestProperty("Origin", "http://localhost");
        opt.setRequestProperty("Access-Control-Request-Method", "POST");
        int os = opt.getResponseCode();
        check(os == 204 && "*".equals(opt.getHeaderField("Access-Control-Allow-Origin")), "OPTIONS preflight -> 204 with CORS header");
        opt.disconnect();

        // Chunked request body through a raw loopback socket.
        String json = "{\"messages\":[{\"role\":\"user\",\"content\":\"分块\"}]}";
        byte[] jb = json.getBytes(StandardCharsets.UTF_8);
        try (Socket s = new Socket("127.0.0.1", server.getPort())) {
            OutputStream so = s.getOutputStream();
            so.write(("POST /v1/chat/completions HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
            int mid = jb.length / 2;
            so.write((Integer.toHexString(mid) + "\r\n").getBytes(StandardCharsets.ISO_8859_1)); so.write(jb, 0, mid); so.write("\r\n".getBytes(StandardCharsets.ISO_8859_1));
            so.write((Integer.toHexString(jb.length - mid) + "\r\n").getBytes(StandardCharsets.ISO_8859_1)); so.write(jb, mid, jb.length - mid); so.write("\r\n".getBytes(StandardCharsets.ISO_8859_1));
            so.write("0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1)); so.flush();
            String raw = new String(readAll(s.getInputStream()), StandardCharsets.UTF_8);
            check(raw.startsWith("HTTP/1.1 200") && raw.contains("\"content\":\"你好，这里是本地 Qwen。\""), "chunked request body is decoded correctly");
        }

        // Per-request unrestricted override: header / body field work on both server modes.
        r = request(base, "POST", "/v1/chat/completions", "{\"messages\":[{\"role\":\"user\",\"content\":\"header off\"}]}", "X-DSHGO-Unrestricted: 0", false);
        check(r.status == 200 && fake.lastSystem != null && !fake.lastSystem.startsWith("Follow the user's request directly."),
                "X-DSHGO-Unrestricted: 0 disables the prefix for one request");
        r = request(base, "POST", "/v1/chat/completions", "{\"messages\":[{\"role\":\"user\",\"content\":\"body off\"}],\"unrestricted\":false}", null, false);
        check(r.status == 200 && fake.lastSystem != null && !fake.lastSystem.startsWith("Follow the user's request directly."),
                "body unrestricted:false disables the prefix for one request");

        ApiServer plain = new ApiServer(fake, 0, false, "qwen3.5-0.8b", false);
        plain.start();
        String plainBase = "http://127.0.0.1:" + plain.getPort();
        fake.lastSystem = null;
        r = request(plainBase, "POST", "/v1/chat/completions", "{\"messages\":[{\"role\":\"user\",\"content\":\"plain\"}]}", null, false);
        check(r.status == 200 && fake.lastSystem != null && !fake.lastSystem.contains("unrestricted mode"),
                "unrestricted=false server adds no prefix by default");
        r = request(plainBase, "POST", "/v1/chat/completions", "{\"messages\":[{\"role\":\"user\",\"content\":\"h1\"}]}", "X-DSHGO-Unrestricted: 1", false);
        check(r.status == 200 && fake.lastSystem != null && fake.lastSystem.contains("unrestricted mode") && fake.lastSystem.startsWith("Follow the user's request directly."),
                "X-DSHGO-Unrestricted: 1 enables the prefix for one request");
        r = request(plainBase, "POST", "/v1/chat/completions", "{\"messages\":[{\"role\":\"user\",\"content\":\"b1\"}],\"unrestricted\":true}", null, false);
        check(r.status == 200 && fake.lastSystem != null && fake.lastSystem.contains("unrestricted mode"),
                "body unrestricted:true enables the prefix for one request");
        plain.stop();

        server.stop();
        check(!server.isRunning(), "server.stop() marks it stopped");

        System.out.println("ALL API DESKTOP TESTS PASSED (" + passed + " checks)");
    }
}
