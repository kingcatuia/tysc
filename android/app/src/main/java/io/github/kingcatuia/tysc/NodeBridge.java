package io.github.kingcatuia.tysc;

/** Loads Node.js (libnode.so of nodejs-mobile) and runs it inside this process. Only ever used by the service process (":node"). */
final class NodeBridge {
    private NodeBridge() {}

    private static boolean loaded;

    static synchronized void load() {
        if (loaded) return;
        System.loadLibrary("c++_shared");
        System.loadLibrary("node");
        System.loadLibrary("tysc_native");
        loaded = true;
    }

    /** Runs Node.js with these arguments (argv[0] is "node") in the calling thread. Returns only when Node.js ends. */
    static int run(String[] args) {
        load();
        return startNode(args);
    }

    private static native int startNode(String[] args);
}
