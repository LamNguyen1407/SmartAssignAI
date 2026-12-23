// Chỉ chạy trong sandbox. Fork hỏng vì chạm trần thì vẫn lặp, nên chỉ dừng khi bị giết.
#include <unistd.h>

int main() {
    while (true) {
        if (fork() < 0) {
            usleep(1000);
        }
    }
}
