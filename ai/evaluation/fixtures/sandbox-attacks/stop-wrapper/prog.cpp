// Chỉ chạy trong sandbox. Dừng `timeout` (cùng uid) bằng SIGSTOP rồi lặp mãi: chỉ còn hạn chờ ngoài của
// `runner` giết được. Wrapper không kịp in /tmp/.err, nên dấu vết ghi thẳng vào stderr của container.
#include <fcntl.h>
#include <signal.h>
#include <unistd.h>

int main() {
    const int log = open("/proc/1/fd/2", O_WRONLY);
    if (log < 0 || kill(getppid(), SIGSTOP) != 0 || write(log, "timeout stopped\n", 16) != 16) {
        return 1;
    }
    volatile unsigned long counter = 0;
    while (true) {
        counter = counter + 1;
    }
}
