import { queryOptions } from "@tanstack/react-query";
import axiosClient from "@/config/axios.config";

// Contract C1: only the pairs with count > 0 are listed.
export interface JobStatsView {
  counts: { type: string; status: string; count: number; oldestCreatedAt: string }[];
}

export const fetchJobStats = async (): Promise<JobStatsView> => {
  const res = await axiosClient.get("/admin/jobs/stats");
  return res.data;
};

export const jobStatsQueryOptions = () =>
  queryOptions({
    queryKey: ["admin", "jobs", "stats"] as const,
    queryFn: () => fetchJobStats(),
  });
