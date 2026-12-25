# Mười câu SUS, bản tiếng Việt

> **Bản dịch của nhóm, chưa kiểm định.** Nêu điều này cạnh mọi điểm SUS được báo cáo.

Nguồn: J. Brooke, "SUS: a 'quick and dirty' usability scale", trong P. W. Jordan, B. Thomas, B. A. Weerdmeester, I. L. McClelland (biên tập), *Usability Evaluation in Industry*, Taylor & Francis, 1996, tr. 189–194.

Lời dẫn trên biểu mẫu: "Với mỗi câu, chọn mức đúng nhất với cảm nhận của bạn ngay sau khi dùng thử. Không có câu trả lời đúng hay sai." Thang: 1 = Hoàn toàn không đồng ý, 5 = Hoàn toàn đồng ý.

| Cột | Câu |
|---|---|
| `Q1` | Tôi nghĩ mình sẽ muốn dùng hệ thống này thường xuyên. |
| `Q2` | Tôi thấy hệ thống phức tạp hơn mức cần thiết. |
| `Q3` | Tôi thấy hệ thống dễ dùng. |
| `Q4` | Tôi nghĩ mình sẽ cần người rành kỹ thuật giúp mới dùng được hệ thống này. |
| `Q5` | Tôi thấy các chức năng của hệ thống gắn kết tốt với nhau. |
| `Q6` | Tôi thấy hệ thống có quá nhiều chỗ thiếu nhất quán. |
| `Q7` | Tôi nghĩ hầu hết mọi người sẽ học cách dùng hệ thống này rất nhanh. |
| `Q8` | Tôi thấy hệ thống rất rườm rà khi dùng. |
| `Q9` | Tôi thấy tự tin khi dùng hệ thống. |
| `Q10` | Tôi phải học nhiều thứ trước khi dùng được hệ thống. |

Giữ nguyên thứ tự: câu lẻ là câu khen, câu chẵn là câu chê, và cách tính dựa vào điều đó.

## Cách tính

Với câu trả lời `x` từ 1 đến 5: câu lẻ được `x − 1`, câu chẵn được `5 − x`. Cộng mười câu rồi nhân 2,5, ra điểm từ 0 đến 100 cho mỗi người. `sus_score` trong `ai/evaluation/survey.py` tính đúng như vậy; dòng thiếu câu hay có giá trị ngoài 1–5 bị loại và được đếm riêng.

Điểm SUS không phải phần trăm người hài lòng.
