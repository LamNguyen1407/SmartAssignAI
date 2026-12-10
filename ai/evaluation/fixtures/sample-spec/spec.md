# Bài tập lớn Kỹ thuật lập trình: Trạm sạc xe điện (phiên bản 1.1)

Môn học: Kỹ thuật lập trình (C++). Hình thức: bài làm cá nhân. Phiên bản 1.1, phát hành ngày 21/09/2026. Người ra đề và trả lời câu hỏi về đề: giảng viên phụ trách môn học.

Sinh viên đọc toàn bộ đề trước khi bắt đầu. Những thay đổi so với phiên bản trước được ghi ở mục 8.

## 1. Chuẩn đầu ra

Bài tập lớn này đánh giá các chuẩn đầu ra sau của môn học:

- **CĐR1.** Phân rã một bài toán thành các hàm có nhiệm vụ rõ ràng; truyền tham số theo giá trị, theo tham chiếu và truyền mảng đúng cách.
- **CĐR2.** Dùng mảng một chiều và chuỗi ký tự để lưu trữ, tìm kiếm và biến đổi dữ liệu.
- **CĐR3.** Đọc dữ liệu từ tệp văn bản, kiểm tra tính hợp lệ của dữ liệu đầu vào và xử lý đúng các trường hợp biên.

Bài không dùng lập trình hướng đối tượng: sinh viên không cần và không nên định nghĩa lớp (`class`). Mọi dữ liệu được truyền giữa các hàm qua tham số và mảng.

## 2. Giới thiệu

### 2.1. Bối cảnh

Một khu chung cư mới lắp một trạm sạc xe điện dùng chung cho cư dân và khách. Mỗi lần một xe cắm sạc rồi rút ra được gọi là một **phiên sạc**. Máy sạc ghi mỗi phiên sạc thành một dòng trong tệp nhật ký: biển số xe do bảo vệ nhập tay, thời điểm bắt đầu, thời điểm kết thúc, lượng điện đã sạc, và xe có thuộc diện thành viên hay không. Cư dân đăng ký thành viên với ban quản lý thì được giảm giá điện.

Ban quản lý cần một chương trình nhỏ để làm bốn việc: chuẩn hoá biển số xe vốn được nhập không thống nhất; tính tiền cho từng phiên sạc; đọc tệp nhật ký cuối ngày; và lập thống kê theo từng xe. Sinh viên viết các hàm của chương trình này theo bốn nhiệm vụ ở mục 3. Phần nhập tham số dòng lệnh và in kết quả đã có sẵn trong bộ khởi đầu (mục 4).

### 2.2. Quy ước chung

- Thời điểm trong ngày được biểu diễn bằng **số phút tính từ 00:00**: 00:00 là 0, 08:30 là 510, 17:00 là 1020, 24:00 là 1440. Mọi phiên sạc bắt đầu và kết thúc trong cùng một ngày; không có phiên nào kéo qua nửa đêm.
- Lượng điện tính bằng kWh, kiểu `double`, không âm.
- Số tiền tính bằng đồng, kiểu `int`. Trong đề, số tiền được viết với dấu chấm ngăn cách hàng nghìn, ví dụ 49.000 đồng; trong code và trong kết quả in ra không có dấu ngăn cách, ví dụ `49000`.
- Biển số xe sau khi chuẩn hoá chỉ gồm chữ số và chữ cái in hoa (mục 3.1).
- Các hằng số giá được khai báo sẵn trong `charging.h` (mục 4.2). Sinh viên dùng các hằng số này thay vì viết lại số cụ thể trong code.
- Trừ khi đề nói khác, các hàm của bốn nhiệm vụ không in gì ra màn hình và không đọc từ bàn phím.

## 3. Nhiệm vụ

Bài gồm bốn nhiệm vụ. Mỗi nhiệm vụ mô tả một hoặc vài hàm đã được khai báo trong `charging.h`; sinh viên viết phần thân của các hàm đó trong `charging.cpp`. Không được đổi tên, kiểu trả về hay danh sách tham số của các hàm đã khai báo. Sinh viên được viết thêm hàm phụ trong `charging.cpp` và được gọi hàm của nhiệm vụ này trong nhiệm vụ khác.

Các nhiệm vụ được chấm độc lập: mỗi hàm có test riêng. Tuy vậy, nhiệm vụ sau dùng kết quả của nhiệm vụ trước, nên sinh viên nên làm theo thứ tự.

### 3.1. Nhiệm vụ 1: Chuẩn hoá biển số xe

```cpp
std::string normalizePlate(const std::string& raw);
```

**Đầu vào.** `raw` là biển số xe đúng như bảo vệ nhập. Chuỗi có thể chứa chữ thường, dấu cách, dấu chấm và dấu gạch ngang ở vị trí bất kỳ, kể cả ở đầu và cuối chuỗi.

**Xử lý.** Hàm thực hiện lần lượt ba bước:

1. Bỏ mọi dấu cách (`' '`), dấu chấm (`'.'`) và dấu gạch ngang (`'-'`).
2. Đổi mọi chữ cái thường `a` đến `z` thành chữ in hoa tương ứng.
3. Kiểm tra chuỗi thu được. Chuỗi hợp lệ khi thoả **đồng thời** bốn điều kiện:
   - độ dài là 8 hoặc 9 ký tự;
   - ký tự thứ nhất và ký tự thứ hai là chữ số `0` đến `9`;
   - ký tự thứ ba là chữ cái `A` đến `Z`;
   - mọi ký tự từ ký tự thứ tư trở đi là chữ số.

**Đầu ra.** Nếu chuỗi hợp lệ, hàm trả về chuỗi đó, không còn dấu phân cách nào. Nếu không hợp lệ, hàm trả về đúng chuỗi `"INVALID"`.

**Giá trị biên.** Chuỗi rỗng, hoặc chuỗi chỉ gồm dấu cách, dấu chấm và dấu gạch ngang, cho kết quả `"INVALID"`. Ký tự bất kỳ khác chữ số, chữ cái, dấu cách, dấu chấm và dấu gạch ngang (ví dụ `'_'`, `'/'`, ký tự tab) không bị bỏ ở bước 1, nên làm chuỗi không hợp lệ ở bước 3.

**Làm tròn.** Hàm không làm tròn số nào: chỉ biến đổi và kiểm tra chuỗi, nên kết quả hợp lệ luôn là chuỗi đã chuẩn hoá nguyên vẹn, không bị cắt hay thêm ký tự.

**Ví dụ.**

| Lời gọi | Kết quả | Giải thích |
|---|---|---|
| `normalizePlate("59x1-234.56")` | `"59X123456"` | Sau hai bước đầu còn 9 ký tự, đúng mọi điều kiện |
| `normalizePlate(" 51a 123.45")` | `"51A12345"` | Dấu cách ở đầu và ở giữa bị bỏ; còn 8 ký tự |
| `normalizePlate("5A-12345")` | `"INVALID"` | Còn `"5A12345"`, chỉ 7 ký tự |
| `normalizePlate("29AB-12345")` | `"INVALID"` | Ký tự thứ tư là `B`, không phải chữ số |
| `normalizePlate("")` | `"INVALID"` | Chuỗi rỗng |

### 3.2. Nhiệm vụ 2: Tính tiền một phiên sạc

```cpp
int calculateFee(int startMinute, int endMinute, double energyKwh, bool isMember);
```

**Đầu vào.** `startMinute` và `endMinute` là thời điểm bắt đầu và kết thúc phiên, tính bằng phút từ 00:00 (mục 2.2). `energyKwh` là lượng điện đã sạc. `isMember` bằng `true` nếu xe thuộc diện thành viên.

**Đầu vào không hợp lệ.** Hàm trả về `-1` khi gặp ít nhất một trong các trường hợp sau: `startMinute < 0`; `endMinute > 1440`; `endMinute <= startMinute`; `energyKwh < 0`. Phiên có `energyKwh` bằng 0 vẫn hợp lệ: xe đã đầy pin nhưng vẫn chiếm chỗ sạc.

**Cách tính.** Tiền một phiên gồm hai phần: tiền điện và phí chiếm chỗ.

*Tiền điện* bằng `energyKwh` nhân đơn giá. Đơn giá phụ thuộc thời điểm **bắt đầu** phiên:

| Khung giờ bắt đầu | Phút tương ứng | Đơn giá (đồng/kWh) | Hằng số |
|---|---|---|---|
| Cao điểm, từ 17:00 đến 20:59 | từ 1020 đến 1259 | 4.200 | `PEAK_PRICE` |
| Mọi thời điểm khác | | 3.500 | `NORMAL_PRICE` |

Phiên bắt đầu ngoài giờ cao điểm nhưng kéo dài vào giờ cao điểm vẫn tính đơn giá thường cho toàn bộ lượng điện; phiên bắt đầu trong giờ cao điểm và kéo dài ra ngoài vẫn tính đơn giá cao điểm cho toàn bộ lượng điện. Xe thành viên được giảm 10% tiền điện, tức tiền điện nhân với 0,9 (`MEMBER_RATE`). Mức giảm này không áp dụng cho phí chiếm chỗ.

*Phí chiếm chỗ* tính theo thời lượng phiên, bằng `endMinute - startMinute` phút:

- 60 phút đầu miễn phí (`FREE_MINUTES`).
- Phần vượt quá 60 phút được chia thành các khối 30 phút (`BLOCK_MINUTES`); khối cuối chưa đủ 30 phút vẫn tính là một khối. Mỗi khối 5.000 đồng (`BLOCK_FEE`).
- Phí chiếm chỗ của một phiên không vượt quá 40.000 đồng (`MAX_PARKING_FEE`).

Ví dụ về phí chiếm chỗ: phiên 60 phút không mất phí; phiên 61 phút tính 1 khối; phiên 90 phút tính 1 khối; phiên 91 phút tính 2 khối; phiên từ 271 phút trở lên chạm mức trần 40.000 đồng.

**Làm tròn.** Tổng bằng tiền điện (sau khi giảm, nếu có) cộng phí chiếm chỗ. Kết quả trả về được làm tròn theo hai bước:

1. Làm tròn tổng tới số đồng nguyên gần nhất; phần lẻ đúng 0,5 được làm tròn ra xa số 0, như hàm `round` của `<cmath>`. Bước này loại bỏ sai số của phép tính số thực.
2. Làm tròn **lên** tới bội số gần nhất của 1.000 đồng. Số đã là bội của 1.000 thì giữ nguyên.

**Đầu ra.** Số tiền phải trả, tính bằng đồng, hoặc `-1` nếu đầu vào không hợp lệ.

**Giá trị biên.** `startMinute = 0` và `endMinute = 1440` hợp lệ; `endMinute = 1441` và `startMinute = -1` cho `-1`. Phiên bắt đầu lúc 1020 và lúc 1259 là giờ cao điểm; phiên bắt đầu lúc 1260 và lúc 1019 là giờ thường. Thời lượng 60 phút không mất phí chiếm chỗ, 61 phút mất 1 khối; 270 phút mất 35.000 đồng, 271 phút chạm mức trần 40.000 đồng.

**Ví dụ.**

Ví dụ 1. `calculateFee(480, 570, 12.4, false)`. Phiên bắt đầu lúc 08:00, ngoài giờ cao điểm, nên tiền điện là 12,4 × 3.500 = 43.400 đồng. Thời lượng 90 phút, vượt 30 phút, tính 1 khối, phí chiếm chỗ 5.000 đồng. Tổng 48.400 đồng, làm tròn lên thành **49.000**.

Ví dụ 2. `calculateFee(1050, 1200, 20, true)`. Phiên bắt đầu lúc 17:30, trong giờ cao điểm, nên tiền điện là 20 × 4.200 = 84.000 đồng; xe thành viên được giảm 10%, còn 75.600 đồng. Thời lượng 150 phút, vượt 90 phút, tính 3 khối, phí chiếm chỗ 15.000 đồng. Tổng 90.600 đồng, làm tròn lên thành **91.000**.

Ví dụ 3. `calculateFee(600, 660, 0, false)`. Thời lượng đúng 60 phút nên không có phí chiếm chỗ; lượng điện bằng 0 nên tiền điện bằng 0. Kết quả **0**.

Ví dụ 4. `calculateFee(700, 700, 5, false)`. `endMinute` bằng `startMinute` nên đầu vào không hợp lệ. Kết quả **-1**.

### 3.3. Nhiệm vụ 3: Đọc tệp nhật ký phiên sạc

```cpp
int readSessions(const std::string& fileName, std::string plates[], int startMinutes[],
                 int endMinutes[], double energies[], bool members[], int maxSessions);
```

**Đầu vào.** `fileName` là đường dẫn tệp nhật ký. Năm mảng `plates`, `startMinutes`, `endMinutes`, `energies` và `members` do hàm gọi cấp phát, mỗi mảng có ít nhất `maxSessions` phần tử. Phiên hợp lệ thứ `i` (đếm từ 0) được lưu vào phần tử thứ `i` của cả năm mảng.

**Định dạng tệp.** Tệp văn bản, mỗi dòng một bản ghi:

- Dòng đầu tiên luôn là dòng tiêu đề `plate;start;end;energy;member`. Hàm bỏ qua dòng này và không kiểm tra nội dung của nó.
- Mỗi dòng tiếp theo có năm trường, cách nhau bởi dấu chấm phẩy `;`, không có dấu cách thừa quanh dấu `;`. Năm trường lần lượt là:
  1. biển số xe đúng như bảo vệ nhập;
  2. giờ bắt đầu, dạng `HH:MM`;
  3. giờ kết thúc, dạng `HH:MM`;
  4. lượng điện tính bằng kWh, dùng dấu chấm thập phân, ví dụ `12.4` hoặc `20`;
  5. `Y` nếu xe là thành viên, `N` nếu không.
- Tệp có thể được lưu trên Windows; khi đó mỗi dòng kết thúc bằng `\r\n`. Hàm phải bỏ ký tự `\r` ở cuối dòng, nếu có, trước khi tách trường.

**Dòng hợp lệ.** Một dòng (trừ dòng tiêu đề) là hợp lệ khi thoả đồng thời các điều kiện sau:

- có đúng năm trường;
- `normalizePlate` của trường 1 khác `"INVALID"`;
- trường 2 và trường 3 có đúng 5 ký tự dạng `HH:MM`, trong đó `HH` và `MM` là hai chữ số; `HH` từ `00` đến `23` và `MM` từ `00` đến `59`; riêng giờ kết thúc được phép là `24:00`;
- giờ kết thúc sau giờ bắt đầu;
- trường 4 khác rỗng, chỉ gồm chữ số và nhiều nhất một dấu chấm, và có ít nhất một chữ số;
- trường 5 là đúng một ký tự `Y` hoặc `N`, viết in hoa.

**Xử lý.**

- Dòng không hợp lệ bị bỏ qua: không lưu, không in thông báo, và hàm đọc tiếp dòng sau.
- Dòng trống (sau khi bỏ `\r`, không còn ký tự nào) bị bỏ qua, và hàm vẫn đọc tiếp các dòng sau nó. Dòng trống không có nghĩa là hết tệp.
- Với dòng hợp lệ, hàm lưu biển số **đã chuẩn hoá**, giờ bắt đầu và giờ kết thúc đã đổi ra phút (mục 2.2), lượng điện, và `true` hoặc `false` ứng với `Y` hoặc `N`.
- Khi đã lưu đủ `maxSessions` phiên, hàm dừng đọc và bỏ qua mọi dòng còn lại.

**Làm tròn.** Hàm không làm tròn số nào. Lượng điện được lưu đúng giá trị số của trường 4: `8.15` được lưu là 8,15, không phải 8,2 hay 8. Giờ `HH:MM` được đổi ra phút chính xác bằng `HH * 60 + MM`, ví dụ `21:15` là 1275 và `07:10` là 430; không làm tròn theo giờ hay theo khối 30 phút. Các quy tắc làm tròn của mục 3.2 và mục 3.4 áp dụng khi tính tiền và tính trung bình, không áp dụng khi đọc tệp.

**Đầu ra.** Số phiên hợp lệ đã lưu, từ 0 đến `maxSessions`. Nếu không mở được tệp, hàm trả về `-1` và không thay đổi các mảng. Tệp rỗng hoàn toàn, hoặc tệp chỉ có dòng tiêu đề, cho kết quả `0`.

**Giá trị biên.** Giờ kết thúc `24:00` hợp lệ (1440 phút), còn `24:01` và `25:00` thì không; giờ bắt đầu `00:00` hợp lệ (0 phút) và `23:59` là giờ lớn nhất hợp lệ. Giờ kết thúc bằng giờ bắt đầu là không hợp lệ. Trường lượng điện `20` và `0.5` hợp lệ, còn chuỗi rỗng, `.` và `1.2.3` thì không. Với `maxSessions` bằng đúng số dòng hợp lệ, hàm lưu hết các dòng đó.

**Ví dụ.** Tệp `sessions.txt` trong bộ khởi đầu có tám dòng, trong đó dòng 6 là dòng trống:

```text
plate;start;end;energy;member
59x1-234.56;08:00;09:30;12.4;N
51A 123.45;17:30;20:00;20;Y
29AB-12345;10:00;11:00;5;N
51a-123.45;21:15;22:00;3.5;Y

30F-678.90;13:00;12:00;7;N
30F-678.90;06:00;07:10;8.15;N
```

Với `maxSessions = 100`, hàm trả về `4` và lưu:

| `i` | `plates[i]` | `startMinutes[i]` | `endMinutes[i]` | `energies[i]` | `members[i]` |
|---|---|---|---|---|---|
| 0 | `59X123456` | 480 | 570 | 12.4 | `false` |
| 1 | `51A12345` | 1050 | 1200 | 20 | `true` |
| 2 | `51A12345` | 1275 | 1320 | 3.5 | `true` |
| 3 | `30F67890` | 360 | 430 | 8.15 | `false` |

Dòng 4 của tệp bị bỏ vì biển số không hợp lệ (xem ví dụ thứ tư ở mục 3.1). Dòng 6 là dòng trống. Dòng 7 bị bỏ vì giờ kết thúc trước giờ bắt đầu. Với `maxSessions = 2`, hàm trả về `2` và chỉ lưu hai phiên đầu trong bảng trên.

### 3.4. Nhiệm vụ 4: Thống kê theo xe

Ba hàm của nhiệm vụ này làm việc trên các mảng do `readSessions` điền, với `count` là số phiên hợp lệ, tức giá trị trả về của `readSessions`.

```cpp
int totalFeeByPlate(const std::string& plate, const std::string plates[],
                    const int startMinutes[], const int endMinutes[],
                    const double energies[], const bool members[], int count);
std::string findTopPlate(const std::string plates[], const double energies[], int count);
double averageEnergy(const double energies[], int count);
```

**`totalFeeByPlate`.** Hàm chuẩn hoá `plate` bằng `normalizePlate`. Nếu kết quả là `"INVALID"`, hàm trả về `-1`. Ngược lại, hàm trả về tổng `calculateFee` của mọi phiên có biển số trùng với biển số đã chuẩn hoá. Không có phiên nào trùng thì trả về `0`. Tiền của mỗi phiên được làm tròn riêng theo mục 3.2 rồi mới cộng; tổng không làm tròn thêm.

**`findTopPlate`.** Hàm trả về biển số có **tổng** lượng điện lớn nhất, cộng trên mọi phiên của biển số đó. Hai tổng chênh nhau không quá 0,001 kWh được coi là bằng nhau. Nếu nhiều biển số cùng có tổng lớn nhất, hàm trả về biển số xuất hiện sớm nhất trong mảng `plates`. Nếu `count` bằng 0, hàm trả về chuỗi rỗng `""`.

**`averageEnergy`.** Hàm trả về trung bình cộng lượng điện của `count` phiên đầu tiên trong mảng, làm tròn tới 2 chữ số thập phân theo quy tắc phần lẻ đúng một nửa làm tròn ra xa số 0, tức `round(x * 100) / 100`. Nếu `count` nhỏ hơn hoặc bằng 0, hàm trả về `0.0`. Chương trình chính in kết quả này với đúng 2 chữ số sau dấu chấm.

**Giá trị biên.** `count` bằng 0 cho `findTopPlate` kết quả `""`, cho `averageEnergy` kết quả `0.0`, và cho `totalFeeByPlate` kết quả `0` (với biển số hợp lệ). Biển số không hợp lệ cho `totalFeeByPlate` kết quả `-1` dù `count` là bao nhiêu. Hai tổng điện chênh nhau đúng 0,001 kWh vẫn được coi là bằng nhau.

**Ví dụ.** Các lời gọi dưới đây dùng bốn phiên ở ví dụ của mục 3.3, với `count = 4`.

| Lời gọi | Kết quả | Giải thích |
|---|---|---|
| `totalFeeByPlate("51a-123.45", ...)` | `103000` | Hai phiên của `51A12345`: 91.000 + 12.000 |
| `totalFeeByPlate("59X1 234.56", ...)` | `49000` | Một phiên, chính là ví dụ 1 của mục 3.2 |
| `totalFeeByPlate("99Z-99999", ...)` | `0` | Biển số hợp lệ nhưng không có phiên nào |
| `totalFeeByPlate("abc", ...)` | `-1` | Biển số không hợp lệ |
| `findTopPlate(plates, energies, 4)` | `"51A12345"` | 20 + 3,5 = 23,5 kWh, lớn hơn 12,4 và 8,15 |
| `averageEnergy(energies, 4)` | `11.01` | (12,4 + 20 + 3,5 + 8,15) / 4 = 11,0125 |
| `averageEnergy(energies, 0)` | `0.0` | Không có phiên nào |

## 4. Bộ khởi đầu

### 4.1. Các tệp

Bộ khởi đầu `initial.zip` được đăng trên trang môn học, gồm:

| Tệp | Vai trò | Được sửa | Nộp |
|---|---|---|---|
| `main.cpp` | Chương trình chính: nhận tên tệp nhật ký, gọi các hàm và in kết quả | Không | Không |
| `charging.h` | Khai báo hằng số và các hàm của bốn nhiệm vụ | Không | Không |
| `charging.cpp` | Nơi sinh viên viết thân các hàm; ban đầu mỗi hàm chỉ có lệnh `return` tạm | Có | Có |
| `sessions.txt` | Tệp nhật ký mẫu ở mục 3.3 | Có | Không |
| `expected_output.txt` | Kết quả mong đợi khi chạy chương trình với `sessions.txt` | Không | Không |

Sinh viên được tạo thêm tệp nhật ký khác để tự kiểm tra, nhưng chỉ nộp `charging.cpp` (mục 5.1). Khi chấm, `main.cpp` và `charging.h` của bộ khởi đầu được dùng, bất kể sinh viên đã sửa bản của mình hay chưa.

### 4.2. Tệp `charging.h`

```cpp
#ifndef CHARGING_H
#define CHARGING_H

#include <string>

const int NORMAL_PRICE = 3500;      // đồng/kWh
const int PEAK_PRICE = 4200;        // đồng/kWh, phiên bắt đầu từ 17:00 đến 20:59
const int PEAK_START = 1020;        // 17:00
const int PEAK_END = 1259;          // 20:59
const int FREE_MINUTES = 60;
const int BLOCK_MINUTES = 30;
const int BLOCK_FEE = 5000;         // đồng mỗi khối
const int MAX_PARKING_FEE = 40000;  // đồng mỗi phiên
const double MEMBER_RATE = 0.9;     // thành viên trả 90% tiền điện
const int MAX_SESSIONS = 1000;      // số phần tử của mỗi mảng trong main.cpp

std::string normalizePlate(const std::string& raw);
int calculateFee(int startMinute, int endMinute, double energyKwh, bool isMember);
int readSessions(const std::string& fileName, std::string plates[], int startMinutes[],
                 int endMinutes[], double energies[], bool members[], int maxSessions);
int totalFeeByPlate(const std::string& plate, const std::string plates[],
                    const int startMinutes[], const int endMinutes[],
                    const double energies[], const bool members[], int count);
std::string findTopPlate(const std::string plates[], const double energies[], int count);
double averageEnergy(const double energies[], int count);

#endif
```

### 4.3. Chương trình chính

`main.cpp` nhận đúng một tham số dòng lệnh là đường dẫn tệp nhật ký, ví dụ `./charging sessions.txt`. Thiếu tham số thì chương trình in `Usage: ./charging <log-file>` và kết thúc với mã 1.

Chương trình cấp phát năm mảng, mỗi mảng `MAX_SESSIONS` phần tử, rồi gọi `readSessions` với `maxSessions = MAX_SESSIONS`. Nếu `readSessions` trả về `-1`, chương trình in `Cannot open file` và kết thúc với mã 2. Ngược lại, chương trình in lần lượt:

```text
Valid sessions: <số phiên hợp lệ>
Session <thứ tự từ 1> <biển số>: <tiền của phiên>
Total <biển số>: <tổng tiền của biển số>
Top plate: <kết quả của findTopPlate>
Average energy: <kết quả của averageEnergy, 2 chữ số thập phân>
```

Dòng `Session` lặp lại cho từng phiên theo thứ tự trong mảng. Dòng `Total` lặp lại cho từng biển số khác nhau, theo thứ tự biển số đó xuất hiện lần đầu. Kết quả đầy đủ với `sessions.txt` nằm trong `expected_output.txt`.

### 4.4. Gợi ý tự kiểm tra

- Biên dịch bằng đúng lệnh ở mục 5.2 ngay từ đầu, kể cả khi các hàm chưa viết xong, để phát hiện sớm lỗi khai báo.
- So sánh kết quả chạy với `expected_output.txt` bằng công cụ so sánh tệp, ví dụ `diff`.
- Tự viết thêm tệp nhật ký có các dòng biên: dòng trống, dòng kết thúc bằng `\r\n`, giờ `24:00`, giờ `17:00` và `20:59`, phiên đúng 60 phút, lượng điện bằng 0.
- Bộ test dùng để chấm khác các ví dụ trong đề; chạy đúng các ví dụ chưa có nghĩa là đúng mọi test.

## 5. Quy định nộp bài

### 5.1. Tệp nộp

Sinh viên chỉ nộp **một** tệp `charging.cpp`, không nén, không đổi tên. Tệp nộp không được chứa hàm `main`, không được đọc hay ghi tệp nào khác ngoài tệp được truyền vào `readSessions`, và không được in ra màn hình. Các lệnh in dùng để gỡ lỗi phải được xoá trước khi nộp.

### 5.2. Lệnh biên dịch

Bài được biên dịch trên máy chấm bằng đúng lệnh sau, với `main.cpp` và `charging.h` của bộ khởi đầu:

```bash
g++ -std=c++17 -Wall -Wextra -O2 -o charging main.cpp charging.cpp
```

Sinh viên được dùng trình soạn thảo hay môi trường phát triển bất kỳ, nhưng phải tự kiểm tra bài biên dịch được bằng lệnh trên trước khi nộp. Bài không biên dịch được bằng lệnh này nhận 0 điểm toàn bài. Cảnh báo của trình biên dịch không làm mất điểm, nhưng sinh viên nên xử lý hết vì cảnh báo thường chỉ ra lỗi thật.

### 5.3. Thư viện được include

`charging.cpp` chỉ được include các thư viện sau: `<iostream>`, `<fstream>`, `<string>`, `<cmath>`, `<iomanip>`, cùng tệp `"charging.h"`. Mọi thư viện khác đều bị cấm, ví dụ `<vector>`, `<algorithm>`, `<sstream>`, `<map>`, `<cctype>`, `<bits/stdc++.h>`. Máy chấm kiểm tra các dòng `#include` trước khi biên dịch; bài include thư viện ngoài danh sách nhận 0 điểm toàn bài.

### 5.4. Hạn nộp

Hạn nộp là **23:59 ngày 25/10/2026**. Sinh viên nộp trên trang môn học của hệ thống học tập trực tuyến (LMS), mục "Nộp bài tập lớn". Sinh viên được nộp nhiều lần trước hạn; chỉ lần nộp cuối cùng được chấm. Hệ thống tự đóng đúng hạn và không nhận bài gửi qua email.

### 5.5. Hỏi đáp về đề

Mọi câu hỏi về đề được đặt trên diễn đàn môn học, chủ đề "Bài tập lớn: Trạm sạc xe điện". Giảng viên phụ trách không trả lời câu hỏi về đề qua email hay tin nhắn riêng, để mọi sinh viên nhận cùng một thông tin. Trước khi hỏi, sinh viên đọc lại đề và các câu trả lời đã có trên diễn đàn. Câu trả lời của giảng viên phụ trách trên diễn đàn có giá trị như một phần của đề; nếu một câu trả lời làm thay đổi yêu cầu, đề sẽ được phát hành phiên bản mới và ghi vào mục 8.

## 6. Liêm chính học thuật

### 6.1. Làm bài cá nhân

Đây là bài làm cá nhân. Sinh viên được trao đổi với nhau ở mức ý tưởng và khái niệm, nhưng không được chia sẻ, sao chép hay cùng viết mã nguồn. Các bài có mã nguồn giống nhau bất thường, kể cả khi đã đổi tên biến hay đổi thứ tự hàm, đều nhận 0 điểm, không phân biệt người chia sẻ hay người sao chép. Giảng viên phụ trách có thể mời sinh viên giải thích trực tiếp bài làm của mình; sinh viên không giải thích được mã mình nộp thì bài bị xem là không tự làm và xử lý như sao chép.

### 6.2. Công cụ AI

- Sinh viên được dùng công cụ AI (chatbot, trợ lý lập trình) để hỏi về khái niệm C++, cú pháp, ý nghĩa thông báo lỗi biên dịch, và để hỏi về nội dung đề.
- Sinh viên không được dùng công cụ AI để sinh mã cho thân các hàm của bốn nhiệm vụ, hay để sửa mã của mình thành lời giải hoàn chỉnh.
- Nếu có dùng công cụ AI, sinh viên ghi ở đầu `charging.cpp` một comment khai báo tên công cụ và đã dùng vào việc gì. Việc dùng công cụ AI để sinh mã mà không khai báo, khi bị phát hiện, được xử lý như sao chép bài (mục 6.1).

## 7. Cách chấm điểm

- Điểm bài tập lớn tính trên thang 10, chấm tự động bằng bộ test ẩn gồm nhiều test cho mỗi hàm.
- Điểm tối đa của từng nhiệm vụ: Nhiệm vụ 1 được 2 điểm; Nhiệm vụ 2 được 3 điểm; Nhiệm vụ 3 được 2,5 điểm; Nhiệm vụ 4 được 2,5 điểm.
- Mỗi test có giới hạn thời gian 1 giây. Test chạy quá thời gian, hoặc chương trình dừng bất thường trong test đó, nhận 0 điểm cho test đó.
- Giá trị trả về phải khớp chính xác với kết quả mong đợi; riêng `averageEnergy` được chấp nhận sai lệch không quá 0,001.
- Bài vi phạm mục 5.1 (có hàm `main`), mục 5.2 (không biên dịch được) hoặc mục 5.3 (include thư viện bị cấm) nhận 0 điểm toàn bài.
- Điểm cuối cùng có thể bị điều chỉnh theo kết quả kiểm tra liêm chính học thuật ở mục 6.

## 8. Lịch sử thay đổi

| Phiên bản | Ngày | Thay đổi |
|---|---|---|
| 1.0 | 07/09/2026 | Phát hành lần đầu. |
| 1.1 | 21/09/2026 | (1) Sửa kết quả ví dụ 2 của mục 3.2 từ 90.000 thành 91.000: bản 1.0 làm tròn xuống ở bước 2, trong khi quy tắc là làm tròn lên. (2) Bổ sung quy định về dòng trống trong tệp nhật ký ở mục 3.3: dòng trống bị bỏ qua và hàm vẫn đọc tiếp các dòng sau. |
