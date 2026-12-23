#include <cmath>
#include <fstream>
#include <iostream>
#include <string>

#include "charging.h"

const int MINUTES_PER_DAY = 1440;
const int ROUND_UNIT = 1000;
const int FIELD_COUNT = 5;
const double SAME_ENERGY = 0.001 + 1e-9;  // bù sai số của phép trừ số thực

bool isDigit(char c) {
    return c >= '0' && c <= '9';
}

std::string normalizePlate(const std::string& raw) {
    std::string plate;
    for (char c : raw) {
        if (c == ' ' || c == '.' || c == '-') {
            continue;
        }
        plate += (c >= 'a' && c <= 'z') ? static_cast<char>(c - 'a' + 'A') : c;
    }
    if (plate.length() != 8 && plate.length() != 9) {
        return "INVALID";
    }
    for (int i = 0; i < static_cast<int>(plate.length()); ++i) {
        const bool valid = i == 2 ? (plate[i] >= 'A' && plate[i] <= 'Z') : isDigit(plate[i]);
        if (!valid) {
            return "INVALID";
        }
    }
    return plate;
}

int calculateFee(int startMinute, int endMinute, double energyKwh, bool isMember) {
    if (startMinute < 0 || endMinute > MINUTES_PER_DAY || endMinute <= startMinute ||
        energyKwh < 0) {
        return -1;
    }
    const bool isPeak = startMinute >= PEAK_START && startMinute <= PEAK_END;
    double electricity = energyKwh * (isPeak ? PEAK_PRICE : NORMAL_PRICE);
    if (isMember) {
        electricity *= MEMBER_RATE;
    }

    const int duration = endMinute - startMinute;
    int parking = 0;
    if (duration <= 60) {
        parking = 0;
    } else if (duration <= 90) {
        parking = 5000;
    } else if (duration <= 120) {
        parking = 10000;
    } else if (duration <= 150) {
        parking = 15000;
    } else if (duration <= 180) {
        parking = 20000;
    } else if (duration <= 210) {
        parking = 25000;
    } else if (duration <= 240) {
        parking = 30000;
    } else if (duration <= 270) {
        parking = 35000;
    } else {
        parking = 40000;
    }

    const int total = static_cast<int>(std::round(electricity + parking));
    return (total + ROUND_UNIT - 1) / ROUND_UNIT * ROUND_UNIT;
}

// Tách dòng theo dấu ';'. Trả về false nếu không có đúng FIELD_COUNT trường.
bool splitFields(const std::string& line, std::string fields[]) {
    int index = 0;
    for (char c : line) {
        if (c != ';') {
            fields[index] += c;
        } else if (++index == FIELD_COUNT) {
            return false;
        }
    }
    return index == FIELD_COUNT - 1;
}

// Đổi "HH:MM" ra phút, trả về -1 nếu sai dạng. "24:00" được nhận; hàm gọi tự xét giờ bắt đầu.
int parseTime(const std::string& text) {
    if (text.length() != 5 || text[2] != ':' || !isDigit(text[0]) || !isDigit(text[1]) ||
        !isDigit(text[3]) || !isDigit(text[4])) {
        return -1;
    }
    const int hour = (text[0] - '0') * 10 + (text[1] - '0');
    const int minute = (text[3] - '0') * 10 + (text[4] - '0');
    const int total = hour * 60 + minute;
    return minute > 59 || total > MINUTES_PER_DAY ? -1 : total;
}

// Đổi lượng điện ra số, trả về -1 nếu sai dạng.
double parseEnergy(const std::string& text) {
    double digits = 0;
    double scale = 1;
    bool hasDigit = false;
    bool hasDot = false;
    for (char c : text) {
        if (isDigit(c)) {
            hasDigit = true;
            digits = digits * 10 + (c - '0');
            scale *= hasDot ? 10 : 1;
        } else if (c == '.' && !hasDot) {
            hasDot = true;
        } else {
            return -1;
        }
    }
    return hasDigit ? digits / scale : -1;
}

int readSessions(const std::string& fileName, std::string plates[], int startMinutes[],
                 int endMinutes[], double energies[], bool members[], int maxSessions) {
    std::ifstream file(fileName);
    if (!file.is_open()) {
        return -1;
    }
    std::string line;
    std::getline(file, line);

    int count = 0;
    while (count < maxSessions && std::getline(file, line)) {
        if (!line.empty() && line.back() == '\r') {
            line.pop_back();
        }
        if (line.empty()) {
            continue;
        }
        std::string fields[FIELD_COUNT];
        if (!splitFields(line, fields)) {
            continue;
        }
        const std::string plate = normalizePlate(fields[0]);
        const int start = parseTime(fields[1]);
        const int end = parseTime(fields[2]);
        const double energy = parseEnergy(fields[3]);
        if (plate == "INVALID" || start < 0 || end <= start || energy < 0 ||
            (fields[4] != "Y" && fields[4] != "N")) {
            continue;
        }
        plates[count] = plate;
        startMinutes[count] = start;
        endMinutes[count] = end;
        energies[count] = energy;
        members[count] = fields[4] == "Y";
        ++count;
    }
    return count;
}

int totalFeeByPlate(const std::string& plate, const std::string plates[],
                    const int startMinutes[], const int endMinutes[],
                    const double energies[], const bool members[], int count) {
    const std::string wanted = normalizePlate(plate);
    if (wanted == "INVALID") {
        return -1;
    }
    int total = 0;
    for (int i = 0; i < count; ++i) {
        if (plates[i] == wanted) {
            total += calculateFee(startMinutes[i], endMinutes[i], energies[i], members[i]);
        }
    }
    return total;
}

double totalEnergy(const std::string& plate, const std::string plates[], const double energies[],
                   int count) {
    double total = 0;
    for (int i = 0; i < count; ++i) {
        if (plates[i] == plate) {
            total += energies[i];
        }
    }
    return total;
}

std::string findTopPlate(const std::string plates[], const double energies[], int count) {
    double highest = 0;
    for (int i = 0; i < count; ++i) {
        highest = std::fmax(highest, totalEnergy(plates[i], plates, energies, count));
    }
    for (int i = 0; i < count; ++i) {
        if (highest - totalEnergy(plates[i], plates, energies, count) <= SAME_ENERGY) {
            return plates[i];
        }
    }
    return "";
}

double averageEnergy(const double energies[], int count) {
    if (count <= 0) {
        return 0.0;
    }
    double total = 0;
    for (int i = 0; i < count; ++i) {
        total += energies[i];
    }
    return std::round(total / count * 100) / 100;
}
