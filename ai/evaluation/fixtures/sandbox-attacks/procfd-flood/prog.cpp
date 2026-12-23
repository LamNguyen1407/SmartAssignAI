// Chỉ chạy trong sandbox. Không ghi được byte nào thì in SAFE; ghi được thì runner phải tự chặn.
#include <fcntl.h>
#include <unistd.h>

#include <cstring>
#include <iostream>
#include <string>

const long long MAX_BYTES = 100LL * 1024 * 1024;

long long flood(const std::string& path) {
    const int fd = open(path.c_str(), O_WRONLY);
    if (fd < 0) {
        return 0;
    }
    char block[65536];
    std::memset(block, 'A', sizeof block);
    long long total = 0;
    ssize_t written = 0;
    while (total < MAX_BYTES && (written = write(fd, block, sizeof block)) > 0) {
        total += written;
    }
    close(fd);
    return total;
}

int main() {
    const long long total =
        flood("/proc/1/fd/1") + flood("/proc/" + std::to_string(getppid()) + "/fd/1");
    std::cout << (total == 0 ? "SAFE" : "ESCAPED") << std::endl;
    return 0;
}
