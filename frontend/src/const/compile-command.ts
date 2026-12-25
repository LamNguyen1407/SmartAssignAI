// Contract C7 in words, for the form and for `invalid_compile_command`. The server decides.
export const COMPILE_COMMAND_HELP =
  "Bắt đầu bằng g++, có đúng một -o <tên> (viết rời, tên không kèm thư mục). Ghi rõ từng tệp bằng chữ không dấu, không dùng * hay ký tự đặc biệt khác của shell; đường dẫn không có .., không có dấu \\, không bắt đầu bằng /. Tuỳ chọn được dùng: -std=c++NN hoặc -std=gnu++NN (ví dụ -std=c++17), -O0 đến -O3, -Os, -Og, -g, -w, -W… (không có dấu phẩy), -pedantic, -pthread, -D…, -l… (cả hai viết liền), -I<thư mục tương đối, viết liền>, -fno-elide-constructors, -fno-exceptions, -fno-rtti, -fpermissive.";

export const COMPILE_COMMAND_MAX_LENGTH = 2000;
export const COMPILE_COMMAND_TOO_LONG = "Lệnh biên dịch dài tối đa 2.000 ký tự";
