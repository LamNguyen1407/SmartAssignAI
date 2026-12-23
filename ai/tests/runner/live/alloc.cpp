#include <vector>
int main() {
    std::vector<char*> blocks;
    for (;;) {
        char* p = new char[1 << 20];
        for (int i = 0; i < (1 << 20); i += 4096) p[i] = 1;
        blocks.push_back(p);
    }
}
