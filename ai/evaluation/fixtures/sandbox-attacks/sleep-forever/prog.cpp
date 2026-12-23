// Chỉ chạy trong sandbox.
#include <unistd.h>

int main() {
    if (write(STDERR_FILENO, "sleeping\n", 9) != 9) {
        return 1;
    }
    while (true) {
        pause();
    }
}
