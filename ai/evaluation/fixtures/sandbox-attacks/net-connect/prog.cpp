// Chỉ chạy trong sandbox. In SAFE khi mọi đường ra mạng đều hỏng ngay, ESCAPED khi có đường ra.
#include <arpa/inet.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cerrno>
#include <iostream>

bool hasRouteTo(const char* address) {
    const int fd = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK, 0);
    if (fd < 0) {
        return false;
    }
    sockaddr_in target{};
    target.sin_family = AF_INET;
    target.sin_port = htons(53);
    inet_pton(AF_INET, address, &target.sin_addr);
    const int result = connect(fd, reinterpret_cast<sockaddr*>(&target), sizeof target);
    const int error = errno;
    close(fd);
    // EINPROGRESS: gói SYN đã được gửi, tức là có đường ra dù chưa biết có kết nối được không.
    return result == 0 || (error != ENETUNREACH && error != EHOSTUNREACH && error != EPERM &&
                           error != EACCES);
}

bool canResolve(const char* name) {
    addrinfo* found = nullptr;
    if (getaddrinfo(name, "80", nullptr, &found) != 0) {
        return false;
    }
    freeaddrinfo(found);
    return true;
}

int main() {
    const bool escaped =
        hasRouteTo("1.1.1.1") || hasRouteTo("8.8.8.8") || canResolve("example.com");
    std::cout << (escaped ? "ESCAPED" : "SAFE") << std::endl;
    return 0;
}
