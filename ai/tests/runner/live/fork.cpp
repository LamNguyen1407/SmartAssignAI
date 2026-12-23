// In số lần fork thành công; tiến trình con đứng yên cho tới khi container dừng.
#include <cstdio>
#include <unistd.h>
int main() {
    int count = 0;
    for (int i = 0; i < 200; i++) {
        pid_t pid = fork();
        if (pid == 0) {
            pause();
            _exit(0);
        }
        if (pid < 0) break;
        count++;
    }
    std::printf("%d\n", count);
    return 0;
}
