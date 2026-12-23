#include <iomanip>
#include <iostream>
#include <string>

#include "charging.h"

int main(int argc, char* argv[]) {
    if (argc != 2) {
        std::cout << "Usage: ./charging <log-file>" << std::endl;
        return 1;
    }

    static std::string plates[MAX_SESSIONS];
    static int startMinutes[MAX_SESSIONS];
    static int endMinutes[MAX_SESSIONS];
    static double energies[MAX_SESSIONS];
    static bool members[MAX_SESSIONS];

    const int count = readSessions(argv[1], plates, startMinutes, endMinutes, energies, members,
                                   MAX_SESSIONS);
    if (count == -1) {
        std::cout << "Cannot open file" << std::endl;
        return 2;
    }

    std::cout << "Valid sessions: " << count << '\n';
    for (int i = 0; i < count; ++i) {
        std::cout << "Session " << i + 1 << ' ' << plates[i] << ": "
                  << calculateFee(startMinutes[i], endMinutes[i], energies[i], members[i]) << '\n';
    }
    for (int i = 0; i < count; ++i) {
        bool seen = false;
        for (int j = 0; j < i && !seen; ++j) {
            seen = plates[j] == plates[i];
        }
        if (!seen) {
            std::cout << "Total " << plates[i] << ": "
                      << totalFeeByPlate(plates[i], plates, startMinutes, endMinutes, energies,
                                         members, count)
                      << '\n';
        }
    }
    std::cout << "Top plate: " << findTopPlate(plates, energies, count) << '\n';
    std::cout << "Average energy: " << std::fixed << std::setprecision(2)
              << averageEnergy(energies, count) << std::endl;
    return 0;
}
