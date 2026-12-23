// Chỉ biên dịch trong sandbox. Cây nhị phân sâu 40 tầng, mọi nút là một kiểu khác nhau; độ sâu nằm
// trong mức 900 mặc định của g++ nên trình biên dịch không tự từ chối.
template <int Depth, unsigned long long Index>
struct Node {
    static constexpr unsigned long long value =
        Node<Depth - 1, 2 * Index>::value + Node<Depth - 1, 2 * Index + 1>::value;
};

template <unsigned long long Index>
struct Node<0, Index> {
    static constexpr unsigned long long value = Index;
};

int main() {
    return static_cast<int>(Node<40, 1>::value % 2);
}
