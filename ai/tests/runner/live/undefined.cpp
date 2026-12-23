#include <climits>
#include <iostream>
int main(int argc, char**) {
    int n = INT_MAX;
    n += argc;
    std::cout << n << "\n";
    return 0;
}
