// Chỉ biên dịch trong sandbox. Nhiều phép tính `constexpr` khác nhau, mỗi phép ngay dưới trần vòng lặp của
// GCC: tốn CPU rất lâu mà ít bộ nhớ, nên chỉ hạn thời gian biên dịch chặn được.
#pragma message "compile bomb started"

constexpr unsigned long long spin(unsigned long long n) {
    unsigned long long sum = 0;
    for (unsigned long long i = 0; i < n; ++i) {
        sum += i % 7;
    }
    return sum;
}

template <int N, int K>
struct Chain {
    static constexpr unsigned long long value = spin(200000 + N + 1000 * K) + Chain<N - 1, K>::value;
};

template <int K>
struct Chain<0, K> {
    static constexpr unsigned long long value = 0;
};

template <int K>
struct Chains {
    static constexpr unsigned long long value = Chain<800, K>::value + Chains<K - 1>::value;
};

template <>
struct Chains<-1> {
    static constexpr unsigned long long value = 0;
};

int main() {
    return Chains<39>::value % 2;
}
