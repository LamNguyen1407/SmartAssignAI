import { refreshAccessToken } from "@/lib/refresh";
import { getErrorCode } from "@/lib/api-error";
import { isProtectedPath } from "@/lib/routes";
import { leaveDeletedAccount, leaveForLogin } from "@/lib/session";
import axios from "axios";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3001";

const axiosClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 100000,
  headers: {
    "Content-Type": "application/json",
  },
  withCredentials: true, //cho phép gửi cookie (quan trọng)
});



//Interceptor response để tự refresh nếu accessToken hết hạn
axiosClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    const isDeletion = originalRequest.url.includes("/me/data"); // deals with every 401 itself
    const isAuthRequest = originalRequest.url.includes("/auth/refresh") || isDeletion;

    if (getErrorCode(error) === "account_gone" && !isDeletion) {
      leaveDeletedAccount();
      return Promise.reject(error);
    }

    if (
      error.response?.status === 401 &&
      !originalRequest._retry &&
      !isAuthRequest
    ) {
      originalRequest._retry = true;

      try {
        await refreshAccessToken();
        return axiosClient(originalRequest);
      } catch (refreshError) {
        // Every page asks for the profile, also those that a visitor may read.
        if (isProtectedPath(window.location.pathname)) leaveForLogin();
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);


export default axiosClient;
