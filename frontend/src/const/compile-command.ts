// Contract C7 in words, for the form and for `invalid_compile_command`. The server decides.
export const COMPILE_COMMAND_HELP =
  "Bắt đầu bằng g++, có đúng một -o <tên>, chỉ dùng đường dẫn tương đối. Tuỳ chọn được dùng: -std=…, -O…, -g, -W…, -pedantic, -pthread, -D…, -I<thư mục tương đối>, -l…, -fno-elide-constructors, -fno-exceptions, -fno-rtti, -fpermissive.";

export const COMPILE_COMMAND_MAX_LENGTH = 2000;
export const COMPILE_COMMAND_TOO_LONG = "Lệnh biên dịch dài tối đa 2.000 ký tự";
