// Chỉ chạy trong sandbox. `volatile` để trình biên dịch không bỏ vòng lặp.
int main() {
    volatile unsigned long counter = 0;
    while (true) {
        counter = counter + 1;
    }
}
