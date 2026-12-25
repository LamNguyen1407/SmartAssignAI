import axiosClient from "@/config/axios.config";
import type { DeletedCounts } from "@/interface/report.interface";
import { getErrorCode, getErrorStatus } from "@/lib/api-error";
import { refreshAccessToken } from "@/lib/refresh";

// C8: also deletes the account and clears the login cookies.
export const deleteMyData = async (): Promise<{
  deleted: DeletedCounts;
  gradingJobs: "erased" | "pending";
}> => {
  const send = async () => (await axiosClient.delete("/me/data")).data;
  try {
    return await send();
  } catch (err) {
    if (getErrorStatus(err) !== 401 || getErrorCode(err) === "account_gone") throw err;
    // An expired access token. Without a session to renew the caller gets this 401.
    await refreshAccessToken().catch((refreshErr) => {
      const status = getErrorStatus(refreshErr);
      throw status !== undefined && status < 500 ? err : refreshErr;
    });
    return send();
  }
};
