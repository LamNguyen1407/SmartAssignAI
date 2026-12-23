#ifndef CHARGING_H
#define CHARGING_H

#include <string>

const int NORMAL_PRICE = 3500;      // đồng/kWh
const int PEAK_PRICE = 4200;        // đồng/kWh, phiên bắt đầu từ 17:00 đến 20:59
const int PEAK_START = 1020;        // 17:00
const int PEAK_END = 1259;          // 20:59
const int FREE_MINUTES = 60;
const int BLOCK_MINUTES = 30;
const int BLOCK_FEE = 5000;         // đồng mỗi khối
const int MAX_PARKING_FEE = 40000;  // đồng mỗi phiên
const double MEMBER_RATE = 0.9;     // thành viên trả 90% tiền điện
const int MAX_SESSIONS = 1000;      // số phần tử của mỗi mảng trong main.cpp

std::string normalizePlate(const std::string& raw);
int calculateFee(int startMinute, int endMinute, double energyKwh, bool isMember);
int readSessions(const std::string& fileName, std::string plates[], int startMinutes[],
                 int endMinutes[], double energies[], bool members[], int maxSessions);
int totalFeeByPlate(const std::string& plate, const std::string plates[],
                    const int startMinutes[], const int endMinutes[],
                    const double energies[], const bool members[], int count);
std::string findTopPlate(const std::string plates[], const double energies[], int count);
double averageEnergy(const double energies[], int count);

#endif
