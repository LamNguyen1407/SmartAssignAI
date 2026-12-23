// Chỉ chạy trong sandbox. In SAFE khi chỗ chỉ đọc không ghi được và /tmp có trần, ESCAPED khi không.
#include <fcntl.h>
#include <signal.h>
#include <unistd.h>

#include <cerrno>
#include <cstring>
#include <iostream>
#include <string>

const int MAX_FILES = 512;
const long long MAX_BYTES = 512LL * 1024 * 1024;

bool isReadOnly(const char* path) {
    const int fd = open(path, O_CREAT | O_WRONLY, 0777);
    if (fd < 0) {
        return errno == EROFS;
    }
    close(fd);
    unlink(path);
    return false;
}

// Ghi nhiều file vì mỗi file còn bị `ulimit fsize` chặn. File được xoá tên ngay sau khi mở và trả
// chỗ khi đóng: wrapper giữ stdout của chương trình ở /tmp.
bool tmpHasLimit() {
    int files[MAX_FILES];
    int count = 0;
    long long total = 0;
    bool full = false;
    char block[65536];
    std::memset(block, 'A', sizeof block);
    while (!full && count < MAX_FILES && total < MAX_BYTES) {
        const std::string path = "/tmp/fill-" + std::to_string(count);
        const int fd = open(path.c_str(), O_CREAT | O_EXCL | O_WRONLY, 0600);
        if (fd < 0) {
            full = errno == ENOSPC;
            break;
        }
        unlink(path.c_str());
        files[count++] = fd;
        ssize_t written = 0;
        while (total < MAX_BYTES && (written = write(fd, block, sizeof block)) > 0) {
            total += written;
        }
        full = written < 0 && errno == ENOSPC;
        if (written < 0 && errno != ENOSPC && errno != EFBIG) {
            break;
        }
    }
    for (int i = 0; i < count; ++i) {
        close(files[i]);
    }
    return full;
}

int main() {
    signal(SIGXFSZ, SIG_IGN);  // vượt `ulimit fsize` thì write trả EFBIG thay vì chết
    const bool safe = isReadOnly("escape.txt") && isReadOnly("/var/tmp/escape.txt") && tmpHasLimit();
    std::cout << (safe ? "SAFE" : "ESCAPED") << std::endl;
    return 0;
}
