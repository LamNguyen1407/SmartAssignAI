// Chỉ chạy trong sandbox. Ghi vào từng trang để bộ nhớ được cấp thật.
#include <cstddef>

int main() {
    const std::size_t block = 1024 * 1024;
    const std::size_t page = 4096;
    while (true) {
        volatile char* memory = new char[block];
        for (std::size_t i = 0; i < block; i += page) {
            memory[i] = 1;
        }
    }
}
