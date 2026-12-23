// Chỉ chạy trong sandbox. `volatile` để trình biên dịch không bỏ vòng lặp.
#include <unistd.h>

int main() {
    if (write(STDERR_FILENO, "spinning\n", 9) != 9) {
        return 1;
    }
    volatile unsigned long counter = 0;
    while (true) {
        counter = counter + 1;
    }
}
