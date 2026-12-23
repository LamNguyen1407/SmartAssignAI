#include "charging.h"

// Sinh viên viết thân các hàm dưới đây và chỉ nộp tệp này. Lệnh return hiện có chỉ là tạm.

std::string normalizePlate(const std::string& raw) {
    return "";
}

int calculateFee(int startMinute, int endMinute, double energyKwh, bool isMember) {
    return 0;
}

int readSessions(const std::string& fileName, std::string plates[], int startMinutes[],
                 int endMinutes[], double energies[], bool members[], int maxSessions) {
    return 0;
}

int totalFeeByPlate(const std::string& plate, const std::string plates[],
                    const int startMinutes[], const int endMinutes[],
                    const double energies[], const bool members[], int count) {
    return 0;
}

std::string findTopPlate(const std::string plates[], const double energies[], int count) {
    return "";
}

double averageEnergy(const double energies[], int count) {
    return 0.0;
}
