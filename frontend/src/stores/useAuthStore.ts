import { checkAuth } from "@/services/auth.service"
import { getErrorStatus } from "@/lib/api-error"
import { create } from "zustand"
interface AuthState {
    user: any,
    role: string,
    name: string,
    checkAuth: () => Promise<void>,
    loading: boolean,
    // Why the account could not be read; null when there is one, or when nobody is signed in.
    error: unknown,
    logout: () => void,
}

export const useAuthStore = create<AuthState>((set) => ({
    user: null,
    loading: true,
    error: null,
    role: "",
    name: "",
    // `loading` stays for the first check only: it unmounts the whole app, and a login page
    // mounted again would wipe the account that has just logged in.
    checkAuth: async () => {
        try {
            const res = await checkAuth();
            set({ user: res.data.user.userId, role: res.data.user.role, name: res.data.user.name, loading: false, error: null })
        } catch (err) {
            const signedOut = [400, 401].includes(getErrorStatus(err) ?? 0);
            set({ user: null, loading: false, error: signedOut ? null : err })
        }
    }
    ,
    logout: () => set({ user: null, role: "", name: "" }),
}))