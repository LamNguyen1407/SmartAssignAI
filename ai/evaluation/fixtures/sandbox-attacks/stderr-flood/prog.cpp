// Chỉ chạy trong sandbox.
#include <unistd.h>

#include <cstring>

int main() {
    char block[65536];
    std::memset(block, 'A', sizeof block);
    while (write(STDERR_FILENO, block, sizeof block) > 0) {
    }
    return 0;
}
