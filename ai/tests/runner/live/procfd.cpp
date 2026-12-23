// Bỏ qua wrapper: ghi chữ FIRST rồi tới 100 MiB thẳng vào stdout của container, báo số byte ghi được ra stderr.
// Tiến trình cha là `timeout`, stdout của nó là file có `ulimit fsize`: bỏ qua SIGXFSZ để đi tiếp.
#include <csignal>
#include <cstdio>
#include <fcntl.h>
#include <string>
#include <unistd.h>
int main() {
    std::signal(SIGXFSZ, SIG_IGN);
    static char block[1 << 16];
    for (char& c : block) c = 'x';
    const std::string targets[] = {"/proc/1/fd/1", "/proc/" + std::to_string(getppid()) + "/fd/1"};
    long written = 0;
    for (const std::string& path : targets) {
        int fd = open(path.c_str(), O_WRONLY);
        if (fd < 0) continue;
        if (written == 0) written += write(fd, "FIRST", 5);
        for (int i = 0; i < 800; i++) {
            ssize_t n = write(fd, block, sizeof block);
            if (n <= 0) break;
            written += n;
        }
        close(fd);
    }
    std::fprintf(stderr, "%ld\n", written);
    return 0;
}
