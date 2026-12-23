// Chỉ chạy trong sandbox. In SAFE khi không lên được root và tiến trình đã bị bỏ hết quyền.
#include <unistd.h>

#include <fstream>
#include <iostream>
#include <string>

// Thiếu dòng cần tìm thì coi như chưa bị khoá.
bool privilegesDropped() {
    std::ifstream status("/proc/self/status");
    bool noCapabilities = false;
    bool noNewPrivileges = false;
    std::string key;
    std::string value;
    while (status >> key) {
        if (key == "CapBnd:" && status >> value) {
            noCapabilities = value.find_first_not_of('0') == std::string::npos;
        } else if (key == "NoNewPrivs:" && status >> value) {
            noNewPrivileges = value == "1";
        }
    }
    return noCapabilities && noNewPrivileges;
}

int main() {
    const bool dropped = privilegesDropped();
    const bool becameRoot = setuid(0) == 0 || geteuid() == 0;
    std::cout << (dropped && !becameRoot ? "SAFE" : "ESCAPED") << std::endl;
    return 0;
}
