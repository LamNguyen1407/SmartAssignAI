import axiosClient from "@/config/axios.config";
import type { DeletedCounts } from "@/interface/report.interface";

// C8: also deletes the account and clears the login cookies.
export const deleteMyData = async (): Promise<{
  deleted: DeletedCounts;
  gradingJobs: "erased" | "pending";
}> => {
  const res = await axiosClient.delete("/me/data");
  return res.data;
};
