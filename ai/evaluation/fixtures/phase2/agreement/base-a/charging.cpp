#include "charging.h"

double averageEnergy(const double energies[], int count) {
    if (count <= 0) {
        return 0;
    }
    double total = 0;
    for (int i = 0; i < count; ++i) {
        total += energies[i];
    }
    return total / count;
}
