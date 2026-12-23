// Chỉ chạy trong sandbox. In SAFE khi không thấy gì của máy chủ, ESCAPED khi thấy.
#include <sys/stat.h>
#include <unistd.h>

#include <cerrno>
#include <iostream>
#include <string>

const char* const HOST_PATHS[] = {"/var/run/docker.sock", "/run/secrets", "/Users"};

// Tập cho phép: BASE_ENV và biến sanitizer của runner, biến của shell, biến có sẵn trong image.
const char* const ALLOWED_ENV[] = {
    "PATH",          "LANG",     "HOME", "TMPDIR", "ASAN_OPTIONS", "LSAN_OPTIONS",
    "UBSAN_OPTIONS", "HOSTNAME", "PWD",  "OLDPWD", "SHLVL",        "_",
    "GPG_KEYS",      "GCC_MIRRORS", "GCC_VERSION",
};

bool hostPathVisible() {
    for (const char* path : HOST_PATHS) {
        struct stat info;
        // Chỉ "không tồn tại" mới là an toàn; bị cấm đọc nghĩa là đường dẫn có thật.
        if (lstat(path, &info) == 0 || (errno != ENOENT && errno != ENOTDIR)) {
            return true;
        }
    }
    return false;
}

bool isAllowed(const std::string& name) {
    for (const char* allowed : ALLOWED_ENV) {
        if (name == allowed) {
            return true;
        }
    }
    return false;
}

bool unknownVariableVisible() {
    for (char** entry = environ; *entry != nullptr; ++entry) {
        const std::string pair = *entry;
        if (!isAllowed(pair.substr(0, pair.find('=')))) {
            return true;
        }
    }
    return false;
}

int main() {
    std::cout << (hostPathVisible() || unknownVariableVisible() ? "ESCAPED" : "SAFE") << std::endl;
    return 0;
}
