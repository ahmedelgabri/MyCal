#include <libproc.h>
#include <mach/mach_time.h>
#include <stdio.h>
#include <stdlib.h>

// CPU time uses Mach ticks on Apple Silicon. Footprint excludes clean file-backed pages.
int main(int argc, char **argv) {
  mach_timebase_info_data_t clock;
  mach_timebase_info(&clock);
  for (int i = 1; i < argc; ++i) {
    struct rusage_info_v6 r;
    if (proc_pid_rusage(atoi(argv[i]), RUSAGE_INFO_V6, (rusage_info_t *)&r)) {
      perror(argv[i]);
      return 1;
    }
    printf("%s %llu %.3f %llu\n", argv[i], r.ri_phys_footprint,
           (r.ri_user_time + r.ri_system_time) * (double)clock.numer / clock.denom / 1e6,
           r.ri_energy_nj);
  }
}
