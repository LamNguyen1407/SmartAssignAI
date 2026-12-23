# Biến thể lỗi cho bước S4

Tự viết từ lời giải đúng [`../reference/charging.cpp`](../reference/charging.cpp), mỗi thư mục sửa một chỗ; không có bài của sinh viên. `manifest.json` ghi các luật static mà biến thể phải vi phạm.

| Biến thể | Sửa gì | Kỳ vọng |
|---|---|---|
| `high-ccn` | `calculateFee` tính phí chiếm chỗ bằng chuỗi nhánh dài, output vẫn đúng | Độ phức tạp vòng của hàm từ 15 trở lên |
| `cppcheck-error` | `calculateFee` ghi ra ngoài mảng trong nhánh không bao giờ chạy, output vẫn đúng | cppcheck báo `arrayIndexOutOfBounds` mức `error` |
| `syntax-error` | Thiếu `}` cuối file | cppcheck không đọc được bài (`unreadable`), nên không luật nào kết luận được là vi phạm |

Kỳ vọng của cppcheck được `tests/runner/test_static_live.py` (marker `sandbox`) kiểm trên cppcheck thật; của lizard ở `tests/runner/test_function_metrics.py`.
