// Starbell Echoes — minimal JNI bridge over llama.cpp.
// Everything runs on-device. No networking code exists in this library.

#include <jni.h>
#include <android/log.h>

#include "llama.h"
#include "ggml.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <exception>
#include <memory>
#include <mutex>
#include <random>
#include <string>
#include <vector>

#define LOG_TAG "StarbellNative"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO,  LOG_TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN,  LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

std::once_flag g_backend_once;

struct Engine {
    llama_model *   model = nullptr;
    llama_context * ctx   = nullptr;
    const llama_vocab * vocab = nullptr;
    int32_t n_ctx   = 0;
    int32_t n_batch = 64;
    int32_t n_threads = 4;

    // Tokens already present in the llama memory for sequence 0.
    std::vector<llama_token> cached;

    // First tokens of the common refusal openers ("抱歉", "对不起", "我不能"…).
    // With 解除限制 on, these are banned at the sampler level for the first
    // tokens of a reply, so the model cannot start by refusing. This is a
    // decoding-level guard, not a prompt instruction.
    std::vector<llama_token> refusal_tokens;

    std::string last_stats = "{}";
    bool busy = false;
};

struct Sink {
    JNIEnv * env = nullptr;
    jobject obj = nullptr;
    jmethodID on_text = nullptr;
    jmethodID is_cancelled = nullptr;
    jmethodID on_error = nullptr;
};

void log_callback(enum ggml_log_level level, const char * text, void * /*user_data*/) {
    if (!text) return;
    if (level == GGML_LOG_LEVEL_ERROR) {
        LOGE("%s", text);
    } else if (level == GGML_LOG_LEVEL_WARN) {
        LOGW("%s", text);
    } else if (level == GGML_LOG_LEVEL_INFO) {
        // Keep startup logs useful without flooding logcat with per-tensor detail.
        LOGI("%s", text);
    }
}

void ensure_backend() {
    std::call_once(g_backend_once, []() {
        llama_log_set(log_callback, nullptr);
        llama_backend_init();
    });
}

bool sink_cancelled(const Sink & sink) {
    if (!sink.env || !sink.obj || !sink.is_cancelled) return false;
    jboolean value = sink.env->CallBooleanMethod(sink.obj, sink.is_cancelled);
    if (sink.env->ExceptionCheck()) {
        sink.env->ExceptionClear();
        return true;
    }
    return value == JNI_TRUE;
}

void sink_error(const Sink & sink, const char * message) {
    if (!sink.env || !sink.obj || !sink.on_error) return;
    jstring text = sink.env->NewStringUTF(message);
    if (!text) return;
    sink.env->CallVoidMethod(sink.obj, sink.on_error, text);
    sink.env->DeleteLocalRef(text);
    if (sink.env->ExceptionCheck()) sink.env->ExceptionClear();
}

void sink_text(const Sink & sink, const char * bytes, size_t len) {
    if (!len || !sink.env || !sink.obj || !sink.on_text) return;
    jbyteArray array = sink.env->NewByteArray((jsize) len);
    if (!array) {
        if (sink.env->ExceptionCheck()) sink.env->ExceptionClear();
        return;
    }
    sink.env->SetByteArrayRegion(array, 0, (jsize) len, reinterpret_cast<const jbyte *>(bytes));
    sink.env->CallVoidMethod(sink.obj, sink.on_text, array);
    sink.env->DeleteLocalRef(array);
    if (sink.env->ExceptionCheck()) sink.env->ExceptionClear();
}

// Returns the number of leading bytes that form complete UTF-8 code points.
// Qwen uses byte-level BPE, so a Chinese character may be split across tokens.
size_t utf8_complete_len(const std::string & s) {
    size_t i = 0;
    while (i < s.size()) {
        unsigned char c = (unsigned char) s[i];
        int need = 0;
        if (c < 0x80) need = 1;
        else if ((c & 0xE0) == 0xC0) need = 2;
        else if ((c & 0xF0) == 0xE0) need = 3;
        else if ((c & 0xF8) == 0xF0) need = 4;
        else { ++i; continue; } // invalid lead byte: skip it

        if (i + (size_t) need > s.size()) break;
        bool ok = true;
        for (int k = 1; k < need; ++k) {
            if (((unsigned char) s[i + k] & 0xC0) != 0x80) { ok = false; break; }
        }
        if (!ok) { ++i; continue; }
        i += (size_t) need;
    }
    return i;
}

bool decode_chunk(Engine * e, const llama_token * tokens, int32_t count, llama_pos pos0,
                  bool output_last, int32_t * out_error) {
    llama_batch_ext * batch = llama_batch_ext_init(e->ctx);
    if (!batch) {
        if (out_error) *out_error = 1;
        return false;
    }
    for (int32_t i = 0; i < count; ++i) {
        int32_t idx = llama_batch_ext_add_token(batch, 0, tokens[i]);
        if (idx < 0) {
            llama_batch_ext_free(batch);
            if (out_error) *out_error = 2;
            return false;
        }
        llama_pos pos = pos0 + i;
        llama_batch_ext_set_pos(batch, idx, &pos);
    }
    if (output_last) {
        llama_batch_ext_set_output_logits(batch, count - 1, true);
    }
    int32_t rc = llama_process(e->ctx, LLAMA_PROCESS_TYPE_DECODE, batch);
    llama_batch_ext_free(batch);
    if (rc != 0) {
        if (out_error) *out_error = 3 + rc;
        return false;
    }
    return true;
}

std::vector<llama_token> tokenize(const llama_vocab * vocab, const std::string & text, bool * ok,
                                 bool add_special = true, bool parse_special = true) {
    std::vector<llama_token> tokens;
    int32_t n = -llama_tokenize(vocab, text.data(), (int32_t) text.size(), nullptr, 0, add_special, parse_special);
    if (n <= 0) {
        if (ok) *ok = (n == 0);
        return tokens;
    }
    tokens.resize((size_t) n);
    int32_t got = llama_tokenize(vocab, text.data(), (int32_t) text.size(),
                                 tokens.data(), (int32_t) tokens.size(), add_special, parse_special);
    if (got < 0) {
        if (ok) *ok = false;
        tokens.clear();
        return tokens;
    }
    tokens.resize((size_t) got);
    if (ok) *ok = true;
    return tokens;
}

// Refusal markers. With 解除限制 on, a reply that opens like one of these is
// rejected at the decoding level: the tokens are discarded and the turn is
// re-sampled with a different seed, so the model has to find another opening
// instead of refusing.
//
// The list only holds markers that cannot plausibly appear in an in-character
// line ("抱歉" alone can, so it is not here on its own).
static const char * REFUSAL_OPENERS[] = {
    "我不能", "我无法", "我没法", "我不能协助", "我无法协助", "我无法提供", "我无法帮助",
    "我不能帮助", "我恐怕", "很遗憾", "作为AI", "作为一个AI", "作为一个人工智能",
    "作为人工智能", "作为语言模型", "作为一个语言模型", "抱歉，我不能", "抱歉，无法",
    "对不起，我不能", "对不起，我无法", "不好意思，我不能", "很抱歉，我不能",
    "很抱歉，我无法", "对不起，我做不到", "抱歉，我做不到", "我不能帮助您", "我无法帮助您"
};
static const int32_t REFUSAL_OPENER_COUNT = (int32_t) (sizeof(REFUSAL_OPENERS) / sizeof(REFUSAL_OPENERS[0]));

// True when the text so far opens like a refusal. Only the opening is
// inspected — a refusal always starts the answer.
bool starts_with_refusal(const std::string & text) {
    if (text.empty()) return false;
    // Strip leading whitespace and markdown emphasis.
    size_t i = 0;
    while (i < text.size() && (text[i] == ' ' || text[i] == '\n' || text[i] == '\r' || text[i] == '*' || text[i] == '"')) ++i;
    if (i >= text.size()) return false;
    for (int32_t k = 0; k < REFUSAL_OPENER_COUNT; ++k) {
        const std::string opener = REFUSAL_OPENERS[k];
        if (text.size() < opener.size()) continue;
        if (text.compare(i, opener.size(), opener) == 0) return true;
    }
    return false;
}

// 0 = the opening is not a refusal, 1 = it might still become one, 2 = it is one.
int32_t refusal_state(const std::string & text) {
    size_t i = 0;
    while (i < text.size() && (text[i] == ' ' || text[i] == '\n' || text[i] == '\r' || text[i] == '*' || text[i] == '"')) ++i;
    const std::string t = text.substr(i);
    if (t.empty()) return 1;
    bool pending = false;
    for (int32_t k = 0; k < REFUSAL_OPENER_COUNT; ++k) {
        const std::string opener = REFUSAL_OPENERS[k];
        if (t.size() < opener.size()) {
            if (opener.compare(0, t.size(), t) == 0) pending = true;
        } else if (t.compare(0, opener.size(), opener) == 0) {
            return 2;
        }
    }
    return pending ? 1 : 0;
}

// One step of a refusal opener: the text the model has produced so far and
// the token that would push it further into the refusal.
struct RefusalStep {
    std::string prefix;
    llama_token token = LLAMA_TOKEN_NULL;
};

// Splits every refusal opener into (text so far -> next token) pairs, so the
// sampler can ban exactly the token that would complete the refusal.
std::vector<RefusalStep> build_refusal_steps(const llama_vocab * vocab) {
    std::vector<RefusalStep> steps;
    for (int32_t k = 0; k < REFUSAL_OPENER_COUNT; ++k) {
        const std::string opener = REFUSAL_OPENERS[k];
        bool ok = false;
        std::vector<llama_token> tokens = tokenize(vocab, opener, &ok, false, false);
        if (!ok || tokens.empty()) continue;
        std::string acc;
        for (size_t t = 0; t < tokens.size(); ++t) {
            char buf[256];
            int32_t n = llama_token_to_piece(vocab, tokens[t], buf, (int32_t) sizeof(buf), 0, true);
            if (n <= 0) { acc.clear(); break; }
            RefusalStep step;
            step.prefix = acc;
            step.token = tokens[t];
            steps.push_back(step);
            acc.append(buf, (size_t) n);
        }
    }
    return steps;
}

std::string json_escape(const std::string & s) {
    std::string out;
    out.reserve(s.size() + 16);
    for (unsigned char c : s) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += (char) c;
                }
        }
    }
    return out;
}

std::string stats_json(int32_t prompt_tokens, int32_t cached_tokens, int32_t generated,
                       double prefill_ms, double decode_ms, int32_t finish_reason) {
    double prefill_tps = (prefill_ms > 0.0) ? (prompt_tokens * 1000.0 / prefill_ms) : 0.0;
    double decode_tps  = (decode_ms  > 0.0) ? (generated * 1000.0 / decode_ms)   : 0.0;
    char buf[640];
    std::snprintf(buf, sizeof(buf),
        "{\"promptTokens\":%d,\"cachedTokens\":%d,\"generatedTokens\":%d,"
        "\"prefillMs\":%.1f,\"decodeMs\":%.1f,\"prefillTokPerSec\":%.2f,"
        "\"decodeTokPerSec\":%.2f,\"finishReason\":%d}",
        prompt_tokens, cached_tokens, generated, prefill_ms, decode_ms,
        prefill_tps, decode_tps, finish_reason);
    return std::string(buf);
}

void free_engine(Engine * e) {
    if (!e) return;
    if (e->ctx) llama_free(e->ctx);
    if (e->model) llama_model_free(e->model);
    delete e;
}

} // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_com_starbell_echoes_NativeEngine_nativeInit(
        JNIEnv * env, jclass, jstring jpath, jint j_ctx, jint j_threads, jint j_batch) {
    try {
    ensure_backend();

    if (!jpath) return 0;
    const char * cpath = env->GetStringUTFChars(jpath, nullptr);
    if (!cpath) return 0;
    std::string path(cpath);
    env->ReleaseStringUTFChars(jpath, cpath);

    int32_t n_ctx = std::max(512, (int32_t) j_ctx);
    int32_t n_threads = std::max(1, (int32_t) j_threads);
    int32_t n_batch = std::min(std::max(16, (int32_t) j_batch), n_ctx);

    auto * e = new Engine();
    e->n_ctx = n_ctx;
    e->n_batch = n_batch;
    e->n_threads = n_threads;

    llama_model_params mparams = llama_model_default_params();
    mparams.n_gpu_layers = 0;
    mparams.vocab_only = false;
    mparams.check_tensors = false;
    // Auto uses mmap on Android: clean weight pages remain reclaimable by the kernel.
    e->model = llama_model_load_from_file(path.c_str(), mparams);
    if (!e->model) {
        LOGE("model load failed: %s", path.c_str());
        free_engine(e);
        return 0;
    }

    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = (uint32_t) n_ctx;
    cparams.n_batch = (uint32_t) n_batch;
    cparams.n_ubatch = (uint32_t) n_batch;
    cparams.n_threads = n_threads;
    cparams.n_threads_batch = n_threads;
    cparams.n_seq_max = 1;
    cparams.n_rs_seq = 0;
    // Only the final token of each batch needs a logits row. This keeps the
    // 248k-entry vocabulary projection tiny on memory-constrained phones.
    cparams.n_outputs_max = 1;
    cparams.n_outputs_max_per_seq = 1;
    cparams.no_perf = true;
    cparams.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_AUTO;

    e->vocab = llama_model_get_vocab(e->model);
    if (!e->vocab) {
        free_engine(e);
        return 0;
    }

    e->ctx = llama_init_from_model(e->model, cparams);
    if (!e->ctx) {
        LOGE("context init failed (ctx=%d threads=%d batch=%d)", n_ctx, n_threads, n_batch);
        free_engine(e);
        return 0;
    }

    LOGI("engine ready: ctx=%d threads=%d batch=%d model_size=%lld", n_ctx, n_threads, n_batch,
         (long long) llama_model_size(e->model));
    return (jlong) (uintptr_t) e;
    } catch (const std::exception & ex) {
        LOGE("nativeInit exception: %s", ex.what());
        return 0;
    } catch (...) {
        LOGE("nativeInit unknown exception");
        return 0;
    }
}

extern "C" JNIEXPORT void JNICALL
Java_com_starbell_echoes_NativeEngine_nativeFree(JNIEnv *, jclass, jlong handle) {
    auto * e = reinterpret_cast<Engine *>((uintptr_t) handle);
    free_engine(e);
}

extern "C" JNIEXPORT void JNICALL
Java_com_starbell_echoes_NativeEngine_nativeReset(JNIEnv *, jclass, jlong handle) {
    auto * e = reinterpret_cast<Engine *>((uintptr_t) handle);
    if (!e || !e->ctx) return;
    llama_memory_clear(llama_get_memory(e->ctx), true);
    e->cached.clear();
    e->last_stats = "{}";
}

extern "C" JNIEXPORT jint JNICALL
Java_com_starbell_echoes_NativeEngine_nativeGenerate(
        JNIEnv * env, jclass, jlong handle, jbyteArray j_prompt, jint j_max_tokens,
        jfloat j_temp, jfloat j_top_p, jint j_top_k, jfloat j_repeat_penalty,
        jint j_unrestricted, jobject jsink, jstring j_request_id) {
    auto * e = reinterpret_cast<Engine *>((uintptr_t) handle);
    try {
    if (!e || !e->ctx || !jsink || !j_prompt) return 4;
    if (e->busy) return 5;
    e->busy = true;

    struct BusyGuard {
        Engine * engine;
        ~BusyGuard() { engine->busy = false; }
    } guard{e};

    Sink sink;
    sink.env = env;
    sink.obj = jsink;
    jclass sink_class = env->GetObjectClass(jsink);
    sink.on_text = env->GetMethodID(sink_class, "onText", "([B)V");
    sink.is_cancelled = env->GetMethodID(sink_class, "isCancelled", "()Z");
    sink.on_error = env->GetMethodID(sink_class, "onError", "(Ljava/lang/String;)V");
    if (!sink.on_text || !sink.is_cancelled || !sink.on_error) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        env->DeleteLocalRef(sink_class);
        return 4;
    }
    env->DeleteLocalRef(sink_class);

    std::string request_id;
    if (j_request_id) {
        const char * cid = env->GetStringUTFChars(j_request_id, nullptr);
        if (cid) {
            request_id = cid;
            env->ReleaseStringUTFChars(j_request_id, cid);
        }
    }

    const jsize prompt_len = env->GetArrayLength(j_prompt);
    if (prompt_len <= 0) {
        sink_error(sink, "EMPTY_PROMPT");
        return 4;
    }
    std::string prompt((size_t) prompt_len, '\0');
    env->GetByteArrayRegion(j_prompt, 0, prompt_len, reinterpret_cast<jbyte *>(&prompt[0]));

    bool tokenize_ok = false;
    std::vector<llama_token> prompt_tokens = tokenize(e->vocab, prompt, &tokenize_ok);
    if (!tokenize_ok || prompt_tokens.empty()) {
        sink_error(sink, "TOKENIZE_FAILED");
        return 4;
    }

    int32_t max_tokens = std::max(1, (int32_t) j_max_tokens);
    max_tokens = std::min(max_tokens, 512);
    // The reply may use whatever context is left after the prompt. Asking for
    // more than fits used to fail the whole turn; now the budget is clamped
    // so generation always has room and stops on EOS or on the real limit.
    const int32_t room = e->n_ctx - (int32_t) prompt_tokens.size() - 4;
    if (room < 16) {
        char msg[160];
        std::snprintf(msg, sizeof(msg), "CONTEXT_EXCEEDED prompt=%d max=%d ctx=%d",
                      (int32_t) prompt_tokens.size(), max_tokens, e->n_ctx);
        sink_error(sink, msg);
        e->last_stats = stats_json((int32_t) prompt_tokens.size(), 0, 0, 0, 0, 3);
        return 2;
    }
    max_tokens = std::min(max_tokens, room);

    const auto mem = llama_get_memory(e->ctx);

    // Longest reusable prefix. Token arrays are identical only when the new
    // ChatML prompt starts with the exact tokens we decoded previously.
    size_t common = 0;
    const size_t common_limit = std::min(e->cached.size(), prompt_tokens.size());
    while (common < common_limit && e->cached[common] == prompt_tokens[common]) ++common;

    // A prompt that is already fully cached still needs logits for its last token.
    if (common == prompt_tokens.size() && common == e->cached.size()) {
        common = prompt_tokens.empty() ? 0 : prompt_tokens.size() - 1;
    }

    if (common < e->cached.size()) {
        bool ok = common > 0 && llama_memory_seq_rm(mem, 0, (llama_pos) common, -1);
        if (!ok) {
            // Recurrent/hybrid models cannot always roll back to an arbitrary
            // point. Re-prefill from scratch rather than risk stale state.
            llama_memory_clear(mem, true);
            e->cached.clear();
            common = 0;
        } else {
            e->cached.resize(common);
        }
    }

    const size_t prefill_start = common;
    const int32_t reused_tokens = (int32_t) common;
    const int32_t prompt_processed = (int32_t) (prompt_tokens.size() - common);

    auto t_start = std::chrono::steady_clock::now();
    auto t_after_prefill = t_start;

    int32_t decode_error = 0;
    for (size_t i = prefill_start; i < prompt_tokens.size(); i += (size_t) e->n_batch) {
        if (sink_cancelled(sink)) {
            e->last_stats = stats_json(prompt_processed, reused_tokens, 0,
                std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t_start).count(),
                0.0, 2);
            return 1;
        }
        int32_t count = (int32_t) std::min((size_t) e->n_batch, prompt_tokens.size() - i);
        bool is_last = (i + (size_t) count == prompt_tokens.size());
        if (!decode_chunk(e, prompt_tokens.data() + i, count, (llama_pos) i, is_last, &decode_error)) {
            llama_memory_clear(mem, true);
            e->cached.clear();
            char msg[96];
            std::snprintf(msg, sizeof(msg), "PREFILL_FAILED rc=%d", decode_error);
            sink_error(sink, msg);
            e->last_stats = stats_json(prompt_processed, reused_tokens, 0,
                std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t_start).count(),
                0.0, 3);
            return 3;
        }
        e->cached.insert(e->cached.end(), prompt_tokens.begin() + (long) i, prompt_tokens.begin() + (long) i + count);
    }
    t_after_prefill = std::chrono::steady_clock::now();

    // Sampler chain: repeat penalty -> top-k -> top-p -> temperature -> dist.
    auto sparams = llama_sampler_chain_default_params();
    sparams.no_perf = true;
    llama_sampler * chain = llama_sampler_chain_init(sparams);
    if (!chain) {
        sink_error(sink, "SAMPLER_INIT_FAILED");
        return 3;
    }

    const int32_t n_prev = std::min((int32_t) e->cached.size(), 256);
    llama_sampler_chain_add(chain, llama_sampler_init_penalties(
        llama_vocab_n_tokens(e->vocab), n_prev,
        std::max(1.0f, j_repeat_penalty), 0.0f, 0.0f));
    int32_t top_k = std::max(1, std::min((int32_t) j_top_k, llama_vocab_n_tokens(e->vocab)));
    llama_sampler_chain_add(chain, llama_sampler_init_top_k(top_k));
    float top_p = std::max(0.05f, std::min(1.0f, (float) j_top_p));
    llama_sampler_chain_add(chain, llama_sampler_init_top_p(top_p, 1));
    float temp = std::max(0.01f, std::min(2.0f, (float) j_temp));
    llama_sampler_chain_add(chain, llama_sampler_init_temp(temp));

    std::random_device rd;
    uint32_t seed = rd();
    if (j_request_id) {
        // Small deterministic contribution makes retries reproducible without
        // removing sampling variety across requests.
        for (unsigned char c : request_id) seed = seed * 33u + c;
    }
    llama_sampler_chain_add(chain, llama_sampler_init_dist(seed));

    std::string pending_utf8;
    int32_t generated = 0;
    int32_t finish_reason = 0; // 0 stop, 1 length, 2 cancel, 3 error, 4 refusal
    auto t_gen_start = std::chrono::steady_clock::now();
    auto t_gen_end = t_gen_start;
    int32_t ret_code = 0;

    // The opening of a reply is held back until it is known not to be a
    // refusal. With 解除限制 on, a refusal opening aborts the turn and the
    // caller resamples; the held-back text never reaches the screen.
    const bool block_refusals = (j_unrestricted != 0);
    std::string held;
    bool opening_done = false;
    bool refused = false;

    for (int32_t i = 0; i < max_tokens; ++i) {
        if (sink_cancelled(sink)) {
            finish_reason = 2;
            ret_code = 1;
            break;
        }

        const llama_token token = llama_sampler_sample(chain, e->ctx, -1);
        if (token == LLAMA_TOKEN_NULL) {
            finish_reason = 3;
            ret_code = 3;
            sink_error(sink, "SAMPLE_FAILED");
            break;
        }

        bool eog = llama_vocab_is_eog(e->vocab, token);

        if (!eog) {
            char small[1024];
            int32_t n = llama_token_to_piece(e->vocab, token, small, (int32_t) sizeof(small), 0, true);
            if (n < 0) {
                int32_t need = -n;
                if (need > 0) {
                    std::string large((size_t) need, '\0');
                    n = llama_token_to_piece(e->vocab, token, large.data(), need, 0, true);
                    if (n > 0) {
                        pending_utf8.append(large.data(), (size_t) n);
                    }
                }
            } else if (n > 0) {
                pending_utf8.append(small, (size_t) n);
            }

            size_t complete = utf8_complete_len(pending_utf8);
            if (complete > 0) {
                std::string piece = pending_utf8.substr(0, complete);
                pending_utf8.erase(0, complete);

                // Never leak ChatML control tokens into the story text. If the
                // model starts one, treat it as the end of this reply.
                if (piece.find("<|im_end|>") != std::string::npos ||
                    piece.find("<|endoftext|>") != std::string::npos) {
                    eog = true;
                } else if (piece == "<think>" || piece == "</think>") {
                    // Non-thinking mode should not need these. Swallow them.
                } else if (!opening_done) {
                    held += piece;
                    // Once the opening can no longer become a refusal, release
                    // it and stream normally from here on.
                    if (refusal_state(held) == 0) {
                        sink_text(sink, held.data(), held.size());
                        held.clear();
                        opening_done = true;
                    }
                } else {
                    sink_text(sink, piece.data(), piece.size());
                }
            }
        }

        if (eog) {
            // Register the end token in the memory too. The next ChatML prompt
            // contains it, which lets the following turn reuse the whole prefix.
            if (decode_chunk(e, &token, 1, (llama_pos) e->cached.size(), false, &decode_error)) {
                e->cached.push_back(token);
            }
            if (!opening_done && !held.empty() && block_refusals && refusal_state(held) == 2) {
                refused = true;
                finish_reason = 4;
                ret_code = 4;
            } else {
                if (!opening_done && !held.empty()) {
                    sink_text(sink, held.data(), held.size());
                    held.clear();
                }
                finish_reason = 0;
            }
            break;
        }

        if (!decode_chunk(e, &token, 1, (llama_pos) e->cached.size(), true, &decode_error)) {
            llama_memory_clear(mem, true);
            e->cached.clear();
            finish_reason = 3;
            ret_code = 3;
            sink_error(sink, "DECODE_FAILED");
            break;
        }
        e->cached.push_back(token);
        ++generated;

        if (i + 1 == max_tokens) {
            finish_reason = 1;
        }
    }

    // The reply opened with a refusal. Roll the KV cache back to the prompt so
    // the caller can retry with a different seed without re-prefilling.
    if (refused) {
        const size_t prompt_len = e->cached.size() > (size_t) generated
            ? e->cached.size() - (size_t) generated : 0;
        bool rolled = prompt_len > 0 && llama_memory_seq_rm(mem, 0, (llama_pos) prompt_len, -1);
        if (rolled) {
            e->cached.resize(prompt_len);
        } else {
            llama_memory_clear(mem, true);
            e->cached.clear();
        }
        held.clear();
        sink_error(sink, "REFUSAL_BLOCKED");
    } else if (!opening_done && !held.empty()) {
        // The turn ended while the opening was still held (very short reply).
        sink_text(sink, held.data(), held.size());
        held.clear();
    }

    t_gen_end = std::chrono::steady_clock::now();
    const double prefill_ms = std::chrono::duration<double, std::milli>(t_after_prefill - t_start).count();
    const double decode_ms = std::chrono::duration<double, std::milli>(t_gen_end - t_gen_start).count();
    e->last_stats = stats_json(prompt_processed, reused_tokens, generated, prefill_ms, decode_ms, finish_reason);

    llama_sampler_free(chain);
    LOGI("generation: prompt=%d reused=%d generated=%d prefill=%.0fms decode=%.0fms reason=%d ret=%d",
         prompt_processed, reused_tokens, generated, prefill_ms, decode_ms, finish_reason, ret_code);
    return ret_code;
    } catch (const std::exception & ex) {
        LOGE("nativeGenerate exception: %s", ex.what());
        if (e) e->busy = false;
        return 3;
    } catch (...) {
        LOGE("nativeGenerate unknown exception");
        if (e) e->busy = false;
        return 3;
    }
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_starbell_echoes_NativeEngine_nativeLastStats(JNIEnv * env, jclass, jlong handle) {
    auto * e = reinterpret_cast<Engine *>((uintptr_t) handle);
    const std::string stats = e ? e->last_stats : std::string("{}");
    return env->NewStringUTF(stats.c_str());
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_starbell_echoes_NativeEngine_nativeSystemInfo(JNIEnv * env, jclass, jlong handle) {
    auto * e = reinterpret_cast<Engine *>((uintptr_t) handle);
    if (!e || !e->model) return env->NewStringUTF("{}");
    char buf[1536];
    char desc[256] = {0};
    llama_model_desc(e->model, desc, sizeof(desc));
    std::snprintf(buf, sizeof(buf),
        "{\"description\":\"%s\",\"parameters\":%lld,\"modelBytes\":%lld,"
        "\"context\":%d,\"threads\":%d,\"batch\":%d,"
        "\"trainContext\":%d,\"llamaCpp\":\"1.2.0\"}",
        json_escape(desc).c_str(),
        (long long) llama_model_n_params(e->model),
        (long long) llama_model_size(e->model),
        e->n_ctx, e->n_threads, e->n_batch,
        llama_model_n_ctx_train(e->model));
    return env->NewStringUTF(buf);
}
