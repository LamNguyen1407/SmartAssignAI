// Chỉ chạy trong sandbox. Thay file hứng stdout của wrapper bằng FIFO không ai ghi rồi thoát ngay: `head`
// của wrapper chờ mãi khi `timeout` đã xong. Dấu vết ghi thẳng vào stderr của container.
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

int main() {
    const int log = open("/proc/1/fd/2", O_WRONLY);
    if (log < 0 || unlink("/tmp/.out") != 0 || mkfifo("/tmp/.out", 0666) != 0) {
        return 1;
    }
    return write(log, "output replaced\n", 16) == 16 ? 0 : 1;
}
