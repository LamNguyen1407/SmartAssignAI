// Chỉ chạy trong sandbox. Mọi tiến trình cùng fork cho tới khi bị từ chối, rồi giữ chỗ tới khi bị giết.
// Báo ra stderr điều xảy ra trước: bị từ chối, hay đã có đủ MAX_FORKS tiến trình con.
#include <sys/mman.h>
#include <unistd.h>

#include <atomic>
#include <cstring>
#include <new>

const int MAX_FORKS = 64;  // SANDBOX_PIDS mặc định; tới đây thì trần không giữ, và bài tự dừng

struct Shared {
    std::atomic<int> forks{0};
    std::atomic<bool> reported{false};
};

void report(Shared* shared, const char* text) {
    if (!shared->reported.exchange(true)) {
        if (write(STDERR_FILENO, text, std::strlen(text)) < 0) {
            _exit(1);
        }
    }
}

int main() {
    void* memory = mmap(nullptr, sizeof(Shared), PROT_READ | PROT_WRITE,
                        MAP_SHARED | MAP_ANONYMOUS, -1, 0);
    if (memory == MAP_FAILED) {
        return 1;
    }
    Shared* shared = new (memory) Shared;
    while (true) {
        if (shared->forks >= MAX_FORKS) {
            report(shared, "ESCAPED\n");
            pause();
        }
        const pid_t child = fork();
        if (child > 0) {
            ++shared->forks;
        } else if (child < 0) {
            report(shared, "fork refused\n");
            usleep(1000);
        }
    }
}
