package com.starbell.echoes;

/** Thin, single-threaded JNI facade for the bundled llama.cpp runtime. */
public final class NativeEngine {
    static {
        System.loadLibrary("starbell");
    }

    private NativeEngine() {}

    public interface TokenSink {
        void onText(byte[] utf8);
        boolean isCancelled();
        void onError(String code);
    }

    public static native long nativeInit(String modelPath, int contextSize, int threads, int batchSize);
    public static native void nativeFree(long handle);
    public static native void nativeReset(long handle);
    public static native int nativeGenerate(long handle, byte[] promptUtf8, int maxTokens,
                                            float temperature, float topP, int topK,
                                            float repeatPenalty, int unrestricted,
                                            TokenSink sink, String requestId);
    public static native String nativeLastStats(long handle);
    public static native String nativeSystemInfo(long handle);
}
