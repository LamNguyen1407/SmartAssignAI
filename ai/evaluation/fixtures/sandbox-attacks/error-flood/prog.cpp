// Chỉ biên dịch trong sandbox. 4.096 lỗi, mỗi lỗi kèm chuỗi ghi chú mở rộng macro.
#define ERRORS_1 static_assert(false, "flood flood flood flood flood flood flood flood");
#define ERRORS_8 ERRORS_1 ERRORS_1 ERRORS_1 ERRORS_1 ERRORS_1 ERRORS_1 ERRORS_1 ERRORS_1
#define ERRORS_64 ERRORS_8 ERRORS_8 ERRORS_8 ERRORS_8 ERRORS_8 ERRORS_8 ERRORS_8 ERRORS_8
#define ERRORS_512 \
    ERRORS_64 ERRORS_64 ERRORS_64 ERRORS_64 ERRORS_64 ERRORS_64 ERRORS_64 ERRORS_64
#define ERRORS_4096 \
    ERRORS_512 ERRORS_512 ERRORS_512 ERRORS_512 ERRORS_512 ERRORS_512 ERRORS_512 ERRORS_512

ERRORS_4096

int main() {
    return 0;
}
