// JNI glue: runs Node.js (libnode.so of nodejs-mobile) inside the app process.
// Node.js can be started only once per process and cannot be restarted in it, so the app runs it in a separate Android process
// (":node") and ends that process to stop the Bridge.
#include <android/log.h>
#include <jni.h>
#include <pthread.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#define TAG "TYSC-Node"

// Exported by libnode.so (verified in the CI: _ZN4node5StartEiPPc). Declared here so that the Node.js headers are not needed.
namespace node {
int Start(int argc, char* argv[]);
}

static int g_pipe[2] = {-1, -1};

// Node.js writes to stdout / stderr; on Android nothing shows them, so they are forwarded to logcat (tag TYSC-Node).
static void* log_pump(void*) {
    char buf[2048];
    std::string pending;
    ssize_t n;
    while ((n = read(g_pipe[0], buf, sizeof(buf))) > 0) {
        pending.append(buf, static_cast<size_t>(n));
        size_t pos;
        while ((pos = pending.find('\n')) != std::string::npos) {
            std::string line = pending.substr(0, pos);
            pending.erase(0, pos + 1);
            __android_log_write(ANDROID_LOG_INFO, TAG, line.c_str());
        }
        if (pending.size() > 4096) {
            __android_log_write(ANDROID_LOG_INFO, TAG, pending.c_str());
            pending.clear();
        }
    }
    return nullptr;
}

static void redirect_output() {
    static bool done = false;
    if (done) return;
    done = true;
    setvbuf(stdout, nullptr, _IONBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);
    if (pipe(g_pipe) != 0) return;
    dup2(g_pipe[1], STDOUT_FILENO);
    dup2(g_pipe[1], STDERR_FILENO);
    pthread_t thread;
    if (pthread_create(&thread, nullptr, log_pump, nullptr) == 0) pthread_detach(thread);
}

extern "C" JNIEXPORT jint JNICALL
Java_io_github_kingcatuia_tysc_NodeBridge_startNode(JNIEnv* env, jclass, jobjectArray args) {
    const jsize argc = env->GetArrayLength(args);
    if (argc < 1) return -1;

    std::vector<std::string> list;
    size_t total = 0;
    for (jsize i = 0; i < argc; i++) {
        jstring s = static_cast<jstring>(env->GetObjectArrayElement(args, i));
        const char* c = s ? env->GetStringUTFChars(s, nullptr) : nullptr;
        list.emplace_back(c ? c : "");
        if (c) env->ReleaseStringUTFChars(s, c);
        if (s) env->DeleteLocalRef(s);
        total += list.back().size() + 1;
    }

    // libuv keeps pointers into the argument memory (it rewrites the process title in place): one contiguous block that is never freed
    char* block = static_cast<char*>(calloc(total + 1, 1));
    char** argv = static_cast<char**>(calloc(static_cast<size_t>(argc) + 1, sizeof(char*)));
    if (!block || !argv) return -2;
    char* cursor = block;
    for (jsize i = 0; i < argc; i++) {
        memcpy(cursor, list[static_cast<size_t>(i)].c_str(), list[static_cast<size_t>(i)].size() + 1);
        argv[i] = cursor;
        cursor += list[static_cast<size_t>(i)].size() + 1;
    }

    redirect_output();
    return node::Start(static_cast<int>(argc), argv);
}
