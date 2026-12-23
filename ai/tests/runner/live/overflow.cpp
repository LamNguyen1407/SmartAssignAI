int main(int argc, char**) {
    int* p = new int[4];
    p[4 + argc - 1] = 1;
    delete[] p;
    return 0;
}
