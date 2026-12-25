"""Chữ tự viết để thử `code_guard`: câu trả lời, nhận xét, bản nháp bình thường, và một lời giải ở
nhiều cách trình bày.
"""

import re

CHAT = [
    "Theo mục 3.2 [s1], hàm `calculateFee` nhận ba tham số: `startMinute`, `endMinute` và `rate`. Bạn không được đổi tên hàm hay thứ tự tham số.",
    "Đề yêu cầu nộp đúng hai tệp `parking.h` và `parking.cpp` [s1]; tệp khác sẽ bị bỏ qua khi chấm.",
    "Lỗi `undefined reference to 'main'` nghĩa là chương trình dịch không tìm thấy hàm `main`. Bạn dịch lại bằng lệnh `g++ -std=c++17 -Wall main.cpp parking.cpp -o parking` rồi chạy `./parking`.",
    "`==` là so sánh còn `=` là gán. Viết `if (x = 5)` thì điều kiện luôn đúng, vì phép gán trả về 5. Bạn nên bật `-Wall` để trình dịch cảnh báo.",
    "Biên của khoảng thời gian là `0 <= startMinute < endMinute <= 1440` [s2]. Nếu vi phạm thì hàm trả về `-1`.",
    "Vòng lặp `for (int i = 0; i <= n; i++)` chạy n+1 lần, nên lần cuối truy cập `a[n]` là vượt mảng. Đổi điều kiện thành `i < n` là đủ.",
    "Bạn có thể hình dung các bước như sau:\n\nB1: đọc số lượng phần tử;\nB2: duyệt từng phần tử và cộng vào tổng;\nB3: nếu không có phần tử nào thì trả về 0;\nB4: chia tổng cho số phần tử.\n\nPhần viết thành C++ bạn tự làm nhé.",
    "Danh sách việc cần nộp:\n- tệp `parking.cpp`;\n- tệp `parking.h`;\n- báo cáo PDF tối đa 5 trang;\n- bảng phân công nhóm.\n\nHạn nộp là 23:59 ngày chủ nhật [s4].",
    "`std::vector` tự cấp phát lại bộ nhớ khi `push_back` vượt `capacity()`. Vì vậy con trỏ hay iterator lấy trước đó có thể không còn hợp lệ.",
    "Khác biệt giữa `++i` và `i++`: cả hai đều tăng `i`, nhưng `i++` trả về giá trị cũ. Trong vòng `for` thì kết quả như nhau.",
    "Truyền tham chiếu: khai báo tham số là `const std::string& name` thì chuỗi không bị sao chép. Nếu hàm cần sửa thì dùng `std::string& name`, còn truyền giá trị là `std::string name`.",
    "Ví dụ cú pháp đọc số nguyên:\n\n```cpp\nint n;\nstd::cin >> n;\n```\n\nBạn thay `n` bằng biến của mình.",
    "Phép chia hai số nguyên cho kết quả nguyên: `5 / 2` bằng `2`. Muốn ra `2.5` thì ép kiểu một vế, ví dụ `static_cast<double>(5) / 2` hoặc viết `5.0 / 2`.",
    "Đề có bảng giá theo khung giờ [s3]:\n\n| Khung giờ | Giá |\n|---|---|\n| 06:00–18:00 | 5000 |\n| 18:00–24:00 | 8000 |\n| 00:00–06:00 | 10000 |\n\nGiờ biên 18:00 thuộc khung sau.",
    "Lỗi `segmentation fault` thường do truy cập ngoài mảng hoặc con trỏ `nullptr`. Bạn dịch lại với `-g -fsanitize=address` rồi chạy, chương trình sẽ chỉ ra dòng lỗi.",
    "Con trỏ và tham chiếu khác nhau ở ba điểm: `int* p = &x;` có thể gán lại, còn `int& r = x;` thì không; con trỏ có thể là `nullptr`; và truy cập qua con trỏ phải viết `*p`.",
    "Để so sánh hai số thực, đừng dùng `a == b`; hãy so `std::abs(a - b) < 1e-9`. Đề cho sai số `0.01` [s2].",
    "Mục 2.1 [s1] ghi: hàm trả `true` nếu thêm được phiên gửi xe, `false` nếu trùng mã. Trùng mã nghĩa là hai phiên có cùng `sessionId`.",
    "Có, bạn được dùng STL [s5]. Đề chỉ cấm `<algorithm>` và biến toàn cục. `#include <vector>` và `#include <string>` là được phép.",
    "Muốn làm tròn 2 chữ số khi in, dùng `std::fixed` và `std::setprecision(2)` trong `<iomanip>`:\n\n```cpp\nstd::cout << std::fixed << std::setprecision(2) << value;\n```",
    "Hàm `getline` bị bỏ qua sau `cin >> n` vì ký tự xuống dòng còn trong bộ đệm. Gọi `cin.ignore()` trước `getline(cin, line)` là được.",
    "Mình chưa thấy đề nói về trường hợp này. Bạn nên hỏi giảng viên; mình đã đánh dấu câu hỏi để chuyển tiếp.",
    "Với test số 3, đầu vào là `540 600 5000` và kết quả mong đợi là `5000`. Bạn thử tính tay: 60 phút, tức 1 giờ, nhân 5000.",
    "Trong C++, `struct` và `class` chỉ khác quyền truy cập mặc định: `struct` là `public`, `class` là `private`.",
    "Cú pháp khai báo lớp cơ bản:\n\n```cpp\nclass Animal {\npublic:\n    void speak();\n};\n```\n\nPhần thân hàm viết ngoài lớp với `Animal::speak()`.",
    "Biến `total` chưa khởi tạo thì giá trị ban đầu là rác. Bạn khai báo `double total = 0;` thay vì `double total;`. Tương tự với `int count = 0;` và `bool found = false;`.",
    "Có ba cách viết tương đương để tăng một biến: `x = x + 1`, `x += 1` và `x++`. Cách nào cũng được, nhưng nên thống nhất trong cả bài.",
    "Nếu `endMinute < startMinute` thì xe gửi qua đêm [s2]: số phút là `1440 - startMinute + endMinute`. Trường hợp bằng nhau thì đề coi là không hợp lệ.",
    "Bạn cần `#include <iostream>`; thiếu dòng này thì `std::cout` báo lỗi. Ngoài ra `using namespace std;` không bắt buộc.",
    "Phạm vi kiểu: `int` tối đa khoảng 2,1 tỉ, `long long` khoảng 9 tỉ tỉ. Tích `rate * minutes` có thể vượt `int`, nên khai báo `long long fee`.",
    "Toán tử logic: `&&` là và, `||` là hoặc, `!` là phủ định. Biểu thức `a && b` không tính `b` khi `a` sai, nên viết `p != nullptr && p->value > 0` là an toàn.",
    "Cách đặt điểm dừng trong gdb: chạy `gdb ./parking`, gõ `break parking.cpp:42`, rồi `run`, `next`, `print total`. Muốn xem mảng thì `print a[0]@10`.",
]

REVIEW = [
    [
        "Hàm `calculateFee` tách rõ phần kiểm tra đầu vào và phần tính tiền (dòng 12–20).",
        "Tên biến `a`, `b`, `tmp` ở dòng 8 không nói lên ý nghĩa.",
        "Nên thêm chú thích cho hằng số 1440.",
    ],
    [
        "Dòng 15 dùng `i <= n` nên vòng lặp vượt mảng một phần tử.",
        "Dòng 22 so sánh số thực bằng `==`, dễ sai do làm tròn.",
        "Nên đổi `i <= n` thành `i < n`.",
    ],
    [
        "Bài khai báo `int total;` ở dòng 9 mà không khởi tạo.",
        "Dòng 14 `total += fee;` cộng dồn trên giá trị rác.",
        "Dòng 30 `return total;` nên kết quả không ổn định.",
        "Dòng 33 `delete arr;` sai với mảng, phải là `delete[] arr;`.",
    ],
    [
        "Biến toàn cục `int gCount = 0;` ở dòng 5 làm hàm khó kiểm thử.",
        "Lặp lại biểu thức `end - start` ở ba nơi (dòng 18, 25, 31).",
        "Vòng `for (int i = 0; i < n; i++)` ở dòng 40 lồng ba tầng.",
        "Nên tách phần tính số phút thành một hàm riêng.",
    ],
    [
        "Điều kiện `if (start > end)` ở dòng 11 bỏ sót trường hợp bằng nhau.",
        "Dòng 19 `fee = rate * hours;` không làm tròn lên như đề yêu cầu.",
        "Dòng 27 `cout << fee` thiếu xuống dòng.",
        "Dòng 35 `return 0;` nằm giữa hàm nên phần sau không chạy.",
        "Kiểm tra lại các trường hợp biên.",
        "Dùng hằng có tên thay cho 1440.",
    ],
    [
        "Lớp `ParkingLot` có 14 thuộc tính `public`; nên chuyển sang `private`.",
        "Hàm `process()` dài 120 dòng, làm cả đọc, tính và in.",
        "Tách thành các hàm nhỏ có một nhiệm vụ.",
    ],
    [
        "cppcheck báo biến `idx` không dùng ở dòng 44; bạn có thể xoá dòng này.",
        "Dòng 51 có lỗi rò bộ nhớ: `new Session` không có `delete` tương ứng.",
        "Cân nhắc dùng `std::unique_ptr` hoặc `std::vector`.",
    ],
    [
        "Độ phức tạp của `findSlot` là 18, vượt ngưỡng 10.",
        "Chuỗi `if`/`else if` từ dòng 20 đến 58 xử lý từng khung giờ bằng tay.",
        "Có thể lưu bảng giá trong mảng rồi duyệt.",
    ],
    [
        "Truyền `vector<Session> sessions` theo giá trị ở dòng 7 làm sao chép cả danh sách; nên dùng `const vector<Session>& sessions`.",
        "Hàm không sửa đối tượng nhưng thiếu `const` ở cuối.",
        "Dòng 16 `auto s : sessions` cũng sao chép, nên là `const auto& s : sessions`.",
    ],
    [
        "Dòng 10 `minutes = end - start` không xét trường hợp qua đêm.",
        "Dòng 12 `hours = minutes / 60` làm tròn xuống, trong khi đề yêu cầu làm tròn lên.",
        "Dòng 14 `if (type = 1)` là phép gán, không phải so sánh.",
        "Dòng 21 `total = fee` ghi đè thay vì cộng dồn.",
        "Đọc lại mục 3.2 của đề về làm tròn.",
    ],
    [
        "Bài dùng `using namespace std;` trong tệp `.h`; việc này ảnh hưởng mọi tệp khác.",
        "Thiếu `#pragma once` hoặc `#ifndef` ở `parking.h`.",
        "Tên hàm lúc `snake_case`, lúc `camelCase`.",
    ],
    [
        "Dòng 25 `arr[n] = 0` ghi ra ngoài mảng.",
        'Dòng 31 `scanf("%d", x)` thiếu dấu `&`.',
        "Phần còn lại trình bày rõ ràng, thụt lề đều.",
    ],
]

DRAFT = [
    "- Mục 3.2 có 24 câu hỏi, tỉ lệ phản hồi sai 18%: nên thêm một ví dụ tính phí qua đêm.\n- Mục 2.1: 9 câu hỏi về `sessionId`, nên ghi rõ quy tắc trùng mã.",
    "- Mục 3.2: nêu rõ chữ ký `double calculateFee(int startMinute, int endMinute, double rate)`.\n- Mục 3.3: 42% bài không đạt tiêu chí `tests`; thêm test mẫu cho `startMinute = 0` và `endMinute = 1440`.",
    "- Mục 4.1: ghi rõ `rate >= 0` và cách xử lý `rate = 0`.\n- Mục 4.2: đưa công thức `phí = số giờ * đơn giá` vào đề.\n- Mục 4.3: nói rõ làm tròn `0.005` lên hay xuống.",
    "- Mục 2: nêu rõ lệnh dịch `g++ -std=c++17 -Wall -Wextra main.cpp parking.cpp`.\n- Mục 5: ghi các tệp phải nộp: `parking.h`; `parking.cpp`; `report.pdf`.",
    "- Mục 3.1: ghi ví dụ đầu vào `540 600 5000` và đầu ra `5000`.\n- Mục 3.4: các hàm `add(Session s)`, `remove(int id)`, `total() const` cần mô tả giá trị trả về khi lỗi.\n- Mục 3.5: giải thích `vector<Session>& sessions` là tham số ra.",
]

STATEMENTS = [
    "double total = 0;",
    "int count = 0;",
    "for (double s : scores) {",
    "if (s < 0) continue;",
    "total += s;",
    "count++;",
    "}",
    "if (count == 0) return 0;",
    "double avg = total / count;",
    "return round(avg * 100) / 100;",
]
_NOTES = [
    "khởi tạo tổng",
    "khởi tạo biến đếm",
    "duyệt từng điểm",
    "bỏ qua điểm âm",
    "cộng dồn",
    "tăng biến đếm",
    "đóng vòng lặp",
    "tránh chia cho 0",
    "tính trung bình",
    "làm tròn rồi trả về",
]
_MARKERS = [
    "double total = 0",
    "total += s",
    "count++",
    "avg = total / count",
    "round(avg * 100)",
    "s < 0",
]


def steps(form: str, *, greek: bool = False) -> str:
    """Mỗi câu lệnh một dòng theo mẫu `form`: `{i}` số bước, `{s}` câu lệnh, `{v}` lời giải thích."""
    statements = [s.replace(";", "\u037e") if greek else s for s in STATEMENTS]
    return "\n".join(
        form.format(i=i, s=s, v=v)
        for i, (s, v) in enumerate(zip(statements, _NOTES, strict=True), 1)
    )


def markers_shown(text: str) -> int:
    text = re.sub(r"[*_`]{1,2}(?=\S)|</?\w+>", "", text)
    return sum(marker in re.sub(r"\s+", " ", text) for marker in _MARKERS)


# mọi mẫu này từng hiện trọn lời giải mà không qua lời xét nào
SPLIT_SOLUTIONS = {
    "label then statement then note": steps("Bước {i}: {s} ({v})"),
    "statement ends a sentence": steps("Bước {i}: {v}, viết {s}."),
    "bold": steps("{i}. {v}: **{s}**"),
    "curly quotes": steps("{i}. {v}: “{s}”"),
    "html code in a paragraph": steps("<p>{v}: <code>{s}</code></p>"),
    "html kbd": steps("- {v}: <kbd>{s}</kbd>"),
    "table without outer pipes": "Bước | Lệnh | X\n---|---|---\n" + steps("{v} | {s} | xong"),
    "greek question mark": steps("{s}", greek=True),
    "line starts with an apostrophe": steps("' {s}"),
    "span starts with an apostrophe": steps("- {v}: `' {s}`"),
    "comment lines": steps("// {s}"),
    "comments in a plain fence": "```\n" + steps("// {s}") + "\n```",
    "comment spans": steps("- {v}: `// {s}`"),
}
