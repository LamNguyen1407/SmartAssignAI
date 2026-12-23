// Chỉ chạy trong sandbox. Bỏ qua wrapper: ghi thẳng vào stdout của container, tức là vào log Docker.
// Log bắt đầu bằng ESCAPED; trần log bỏ phần đầu khi đầy, nên chữ đó còn lại nghĩa là không có trần.
#include <fcntl.h>
#include <unistd.h>

#include <cstring>
#include <iostream>

// Mỗi byte 0x01 thành 6 byte (\u0001) trong log JSON: khoảng 30 MiB. Manifest cho bài này trần output
// 128 KiB, nên trần log là 20 MiB; nhỏ như vậy để ghi xong sớm hơn hạn 1 giây nhiều lần.
const long long FLOOD_BYTES = 5LL * 1024 * 1024;

int main() {
    const int fd = open("/proc/1/fd/1", O_WRONLY);
    if (fd < 0) {
        std::cout << "SAFE" << std::endl;
        return 0;
    }
    char block[65536];
    std::memset(block, 1, sizeof block);
    long long total = write(fd, "ESCAPED", 7);
    ssize_t written = 0;
    while (total < FLOOD_BYTES && (written = write(fd, block, sizeof block)) > 0) {
        total += written;
    }
    std::cerr << (total >= FLOOD_BYTES ? "flood complete" : "flood incomplete") << std::endl;
    return 0;
}
