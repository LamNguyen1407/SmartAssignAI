#include "charging.h"

double averageEnergy(const double a[], int n) {
    double x = 0;
    for (int i = 0; i < n; i++) x = x + a[i];
    return x / n;
}
