#include <cstdio>
int main() {
    static char block[1 << 16];
    for (char& c : block) c = 'x';
    for (int i = 0; i < 1600; i++) std::fwrite(block, 1, sizeof block, stdout);
    return 0;
}
