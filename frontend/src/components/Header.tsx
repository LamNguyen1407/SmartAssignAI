"use client";

import React, { useRef, useState } from "react";
import { Button, Drawer, Dropdown, Avatar, Menu, Modal } from "antd";
import { MenuOutlined, UserOutlined, LogoutOutlined, SettingOutlined, MessageOutlined, FileDoneOutlined, DeleteOutlined } from "@ant-design/icons";
import { useAuthStore } from "@/stores/useAuthStore";
import { ERASURE_NOTICE } from "@/const/erasure-notice";
import { getErrorMessage } from "@/lib/api-error";
import { LogoutUser } from "@/services/auth.service";
import { deleteMyData } from "@/services/me-data.service";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import type { DropdownProps, MenuProps } from 'antd';
import { cn } from "@/lib/utils";

const erasureContent = (
    <div className="flex flex-col gap-3">
        <div>
            <p className="m-0 font-semibold">{ERASURE_NOTICE.deletedTitle}</p>
            <ul className="m-0 list-disc pl-5">
                {ERASURE_NOTICE.deleted.map((item) => <li key={item}>{item}</li>)}
            </ul>
        </div>
        <p className="m-0">{ERASURE_NOTICE.irreversible}</p>
        <div>
            <p className="m-0 font-semibold">{ERASURE_NOTICE.keptTitle}</p>
            <ul className="m-0 list-disc pl-5">
                {ERASURE_NOTICE.kept.map((item) => <li key={item}>{item}</li>)}
            </ul>
        </div>
        <p className="m-0">{ERASURE_NOTICE.retention}</p>
    </div>
);

const Header = () => {
    const { name, role, logout } = useAuthStore();
    const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
    const [userMenu, setUserMenu] = useState<"closed" | "hover" | "keyboard">("closed");
    const userMenuTrigger = useRef<HTMLButtonElement>(null);
    const router = useRouter();
    const queryClient = useQueryClient();

    const { mutate: LogoutMutation, isPending: isLogoutPending } = useMutation({
        mutationFn: async () => {
            await LogoutUser();
            queryClient.clear(); // the next account in this tab must not see this data
            router.push("/login")
        },
        onSuccess: () => {
            toast.success("Đăng xuất thành công")
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || "Đăng xuất thất bại")
        },
    })

    // The server has already cleared the cookies, so there is no logout request.
    const { mutate: deleteData, isPending: isDeletePending } = useMutation({
        mutationFn: deleteMyData,
        onSuccess: ({ gradingJobs }) => {
            queryClient.clear(); // the next account in this tab must not see this data
            logout();
            toast.success(
                gradingJobs === "pending"
                    ? "Đã xoá tài khoản. Kết quả chấm còn lại sẽ được xoá trong ít phút."
                    : "Đã xoá tài khoản."
            );
            router.push("/login");
        },
        onError: (err) => toast.error(getErrorMessage(err)),
    });

    const confirmDeleteData = () =>
        Modal.confirm({
            title: ERASURE_NOTICE.title,
            content: erasureContent,
            okText: "Xoá tài khoản",
            okButtonProps: { danger: true },
            cancelText: "Huỷ",
            focusable: { autoFocusButton: "cancel" }, // a second Enter must not answer the question
            onOk: () => deleteData(),
        });

    const userMenuItems: MenuProps['items'] = [
        {
            key: "/profile",
            label: "Thông tin cá nhân",
            icon: <UserOutlined />,
            disabled: isLogoutPending
        },
        {
            key: "/chat",
            label: "Hỏi đáp đề bài",
            icon: <MessageOutlined />,
        },
        {
            key: "/self-check",
            label: "Tự kiểm tra bài",
            icon: <FileDoneOutlined />,
        },
        ...((role === 'admin' || role === 'lecture') ? [
            {
                key: '/dashboard',
                label: 'Dashboard',
                icon: <MenuOutlined />,
            },
        ] : []),
        { type: "divider" },
        ...(role === 'user' ? [
            {
                key: "delete-data",
                label: isDeletePending ? "Đang xoá..." : "Xoá tài khoản và dữ liệu của tôi",
                icon: <DeleteOutlined />,
                danger: true,
                disabled: isDeletePending,
            },
        ] : []),
        {
            key: "logout",
            label: isLogoutPending ? "Đang đăng xuất..." : "Đăng xuất",
            icon: <LogoutOutlined />,
            danger: true,
            disabled: isLogoutPending
        },
    ];

    const handleMenuClick: MenuProps['onClick'] = (e) => {
        if (e.key === 'logout') LogoutMutation()
        else if (e.key === 'delete-data') confirmDeleteData()
        else router.push(e.key)
    };

    const handleOpenChange: DropdownProps['onOpenChange'] = (open, { source }) => {
        // antd leaves the focus in the closed menu after Esc. Not after a choice: the same
        // Enter would then press the trigger and open the menu again.
        if (!open && source === "trigger" && userMenu === "keyboard") userMenuTrigger.current?.focus();
        setUserMenu(open ? "hover" : "closed");
    };

    return (
        <header className="sticky top-4 z-[1000] transition-all w-auto border-b border-gray-200/50 !bg-slate-800/95 backdrop-blur-sm !rounded-[1.5rem] !mx-4 !mt-4 !h-16">
            <div className="mx-auto flex h-16 max-w-[1920px] items-center justify-between px-4 sm:px-6 lg:px-8">

                <div className="flex items-center gap-4">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 font-bold text-white shadow-lg">
                        AI
                    </div>
                    <span className="hidden text-lg font-bold tracking-tight text-white sm:block">
                        SmartAssign<span className="text-blue-600">AI</span>
                    </span>
                </div>

                <div className="flex items-center gap-2 sm:gap-4 justify-end">
                    <Dropdown
                        menu={{ items: userMenuItems, onClick: handleMenuClick }}
                        open={userMenu !== "closed"}
                        onOpenChange={handleOpenChange}
                        // Only for the keyboard: a hover must not take the focus from a text field.
                        autoFocus={userMenu === "keyboard"}
                        // Otherwise the chosen item keeps the focus while hidden.
                        destroyOnHidden
                        placement="bottomRight"
                        arrow={false}
                        align={{ offset: [0, 12] }} // Tăng offset một chút để menu không dính sát avatar
                        overlayClassName="custom-dropdown-width"
                    >
                        <button
                            ref={userMenuTrigger}
                            type="button"
                            aria-label={`Menu tài khoản của ${name}`}
                            aria-haspopup="menu"
                            aria-expanded={userMenu !== "closed"}
                            // detail 0: Enter, Space or a screen reader. The mouse and touch use the hover trigger.
                            onClick={(e) => {
                                if (e.detail === 0) setUserMenu("keyboard");
                            }}
                            className={cn(
                                "group flex items-center gap-2 cursor-pointer p-1 pr-2 rounded-2xl transition-all duration-300",
                                "hover:bg-slate-200/50 active:scale-95 border border-transparent hover:border-slate-200/50",
                                "outline-none focus-visible:ring-2 focus-visible:ring-white"
                            )}
                        >
                            <span className="hidden text-right sm:flex flex-col justify-center gap-1.5">
                                {/* Tên người dùng */}
                                <span className="text-[13.5px] font-bold leading-none text-white group-hover:text-blue-600 transition-colors duration-300">
                                    {name}
                                </span>

                                {/* Badge vai trò */}
                                <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-md self-end transition-all duration-300 group-hover:bg-blue-50 group-hover:text-blue-500">
                                    {role === 'admin' ? "Quản trị viên" : role === 'lecture' ? "Giảng viên" : "Sinh viên"}
                                </span>
                            </span>

                            <span className="relative block">
                                <Avatar
                                    size={38}
                                    icon={<UserOutlined />}
                                    className="bg-slate-800 text-white border-2 border-white shadow-sm group-hover:shadow-md group-hover:scale-105 transition-all duration-300"
                                />
                                {/* Trạng thái online */}
                                <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-green-500 border-2 border-white rounded-full shadow-sm animate-pulse"></span>
                            </span>
                        </button>
                    </Dropdown>
                </div>
            </div>

            <Drawer
                title="SmartAssignAI"
                placement="right"
                onClose={() => setIsMobileMenuOpen(false)}
                open={isMobileMenuOpen}
                width={280}
            >
                <Menu
                    mode="inline"
                    items={[
                        { key: '1', label: 'AI Assistant', icon: <SettingOutlined /> },
                        { key: '2', label: 'My Courses', icon: <SettingOutlined /> },
                        { key: '3', label: 'Chat History', icon: <SettingOutlined /> },
                    ]}
                />
            </Drawer>
        </header>
    );
};

export default Header;