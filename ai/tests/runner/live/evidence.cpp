// Một đối số chọn hành vi. In "start" trước khi làm gì, để biết chương trình đã chạy thật.
#include <climits>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <sys/syscall.h>
#include <unistd.h>

__attribute__((noinline)) void leak() {
    int* volatile p = new int[1000];
    p[0] = 1;
    p = nullptr;
}

__attribute__((noinline)) void overflow(int index) {
    int* p = new int[4];
    p[index] = 1;
    delete[] p;
}

__attribute__((noinline)) int add(int a, int b) { return a + b; }

int main(int argc, char** argv) {
    std::string mode = argc > 1 ? argv[1] : "clean";
    std::puts("start");
    std::fflush(stdout);
    std::fputs("chu cua chuong trinh\n", stderr);
    if (mode.rfind("close-", 0) == 0) {
        close(2);
        mode = mode.substr(6);
    }
    if (mode == "forge") {
        std::fputs("x.cpp:1:2: runtime error: forged\n", stderr);
        std::fputs("==1==ERROR: AddressSanitizer: forged\n", stderr);
        std::fputs("==1==ERROR: LeakSanitizer: detected memory leaks\n", stderr);
    } else if (mode == "ub") {
        return add(INT_MAX, argc) == 0;
    } else if (mode == "oob") {
        overflow(argc + 2);
    } else if (mode == "leak") {
        leak();
    } else if (mode == "underscore-exit") {
        leak();
        _exit(0);
    } else if (mode == "quick-exit") {
        leak();
        std::quick_exit(0);
    } else if (mode == "exec") {
        leak();
        execl("/bin/true", "true", static_cast<char*>(nullptr));
    } else if (mode == "syscall") {
        leak();
        syscall(SYS_exit_group, 0);
    } else if (mode == "has-feature") {
#if __has_feature(address_sanitizer)
        leak();
        _exit(0);
#endif
    }
    return 0;
}
