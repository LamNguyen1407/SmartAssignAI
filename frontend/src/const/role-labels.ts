export function roleLabel(role: string | null | undefined): string {
  if (role === "admin") return "Quản trị viên";
  return role === "lecture" ? "Giảng viên" : "Sinh viên";
}
