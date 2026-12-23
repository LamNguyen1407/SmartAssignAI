// Gọi thẳng từng hàm của charging.cpp; đối số duy nhất là tên case. readSessions do nhóm io kiểm.
#include <iomanip>
#include <iostream>
#include <string>

#include "charging.h"

struct Session {
    int start;
    int end;
    double energy;
    bool member;
};

void runNormalize() {
    const std::string raws[] = {
        "59x1-234.56", " 51a 123.45", "-30f.678.90-", "5A-12345", "29AB-12345",
        "51A1234567",  "51A/12345",   " .-. ",        "",
    };
    for (const std::string& raw : raws) {
        std::cout << '[' << raw << "] " << normalizePlate(raw) << '\n';
    }
}

void runFee() {
    const Session sessions[] = {
        {480, 570, 12.4, false},  {1050, 1200, 20, true},   {600, 660, 0, false},
        {700, 700, 5, false},     {-1, 60, 5, false},       {1380, 1441, 5, false},
        {600, 660, -1, false},    {0, 1440, 0, false},      {1019, 1079, 10, false},
        {1020, 1080, 10, false},  {1259, 1319, 10, false},  {1260, 1320, 10, false},
        {600, 661, 0, false},     {600, 690, 0, false},     {600, 691, 0, false},
        {0, 270, 0, false},       {0, 271, 0, false},       {600, 630, 0.1, false},
        {600, 630, 2.0001, false},
    };
    for (const Session& s : sessions) {
        std::cout << s.start << ' ' << s.end << ' ' << s.energy << ' ' << (s.member ? 'Y' : 'N')
                  << ": " << calculateFee(s.start, s.end, s.energy, s.member) << '\n';
    }
}

void runAverage() {
    const double sample[] = {12.4, 20, 3.5, 8.15};
    const double halves[] = {0.125, 0.125};
    const double three[] = {10, 20, 90};
    std::cout << std::fixed << std::setprecision(3);
    std::cout << "sample: " << averageEnergy(sample, 4) << '\n';
    std::cout << "half up: " << averageEnergy(halves, 2) << '\n';
    std::cout << "first two: " << averageEnergy(three, 2) << '\n';
    std::cout << "empty: " << averageEnergy(sample, 0) << '\n';
    std::cout << "negative count: " << averageEnergy(sample, -1) << '\n';
}

int main(int argc, char* argv[]) {
    const std::string name = argc == 2 ? argv[1] : "";
    if (name == "normalize") {
        runNormalize();
    } else if (name == "fee") {
        runFee();
    } else if (name == "average") {
        runAverage();
    } else {
        std::cerr << "unknown case: " << name << '\n';
        return 1;
    }
    return 0;
}
